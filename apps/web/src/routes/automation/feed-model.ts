import type { FeedAction, RouteResponse, listClientFeedsRoute } from '@rumo/contract';
import { bindings, type Keys } from '@rumo/sealing';

import { attempt } from '../board/card-model.js';
import { parseTime } from '../board/format.js';

type UiMachineFeeds = RouteResponse<typeof listClientFeedsRoute>['machines'][number];

export type FeedOutcome = 'created' | 'requeued' | 'rescheduled' | 'closed';

export const FEED_OUTCOMES: readonly FeedOutcome[] = [
  'created',
  'requeued',
  'rescheduled',
  'closed',
];

export const MAX_RUNS = 10;
export const MAX_RUN_TASKS = 20;
export const LAST_ERROR_MAX = 300;
export const HISTORY_ERROR_MAX = 120;

export interface FeedCounts {
  readonly listed: number;
  readonly created: number;
  readonly requeued: number;
  readonly rescheduled: number;
  readonly closed: number;
  readonly failed: number;
}

export interface FeedTaskRef {
  readonly id: string;
  readonly outcome: FeedOutcome;
}

export interface FeedRunView {
  readonly startedAt: string | null;
  readonly at: string;
  readonly ok: boolean;
  readonly invalid: boolean;
  readonly error: string | null;
  readonly counts: FeedCounts;
  readonly tasks: readonly FeedTaskRef[];
}

export interface Feed {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly paused: boolean;
  readonly integration: string | null;
  readonly action: string | null;
  readonly everyMs: number | null;
  readonly runs: readonly FeedRunView[];
  readonly history: 'available' | 'unavailable';
}

export interface MachineFeeds {
  readonly name: string;
  readonly feeds: readonly Feed[];
  readonly requests: readonly string[];
  readonly readable: boolean;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const taskRefs = (value: unknown): readonly FeedTaskRef[] => {
  if (!Array.isArray(value)) return [];
  const refs: FeedTaskRef[] = [];
  for (const entry of value) {
    const { id, outcome } = record(entry);
    if (typeof id !== 'string' || !FEED_OUTCOMES.includes(outcome as FeedOutcome)) continue;
    refs.push({ id, outcome: outcome as FeedOutcome });
  }
  return refs.slice(0, MAX_RUN_TASKS);
};

const parseRun = (value: unknown, errorMax: number, withTasks: boolean): FeedRunView | null => {
  const run = record(value);
  const at = text(run.at);
  if (at === null || parseTime(at) === null || typeof run.ok !== 'boolean') return null;
  if (run.counts === null || typeof run.counts !== 'object') return null;
  const counts = record(run.counts);
  const error = text(run.error);
  return {
    startedAt: text(run.startedAt),
    at,
    ok: run.ok,
    invalid: run.invalid === true,
    error: error === null || error === '' ? null : error.slice(0, errorMax),
    counts: {
      listed: count(counts.listed),
      created: count(counts.created),
      requeued: count(counts.requeued),
      rescheduled: count(counts.rescheduled),
      closed: count(counts.closed),
      failed: count(counts.failed),
    },
    tasks: withTasks ? taskRefs(run.tasks) : [],
  };
};

const parseFeed = (entry: unknown): Feed | null => {
  const { id, name, status, paused, integration, action, everyMs, last, history } = record(entry);
  if (typeof id !== 'string' || typeof name !== 'string') return null;
  const isPaused = paused === true || status === 'paused';
  const newest = parseRun(last, LAST_ERROR_MAX, true);
  const earlier = Array.isArray(history)
    ? history.flatMap((run) => parseRun(run, HISTORY_ERROR_MAX, false) ?? [])
    : [];
  return {
    id,
    name,
    paused: isPaused,
    status: typeof status === 'string' ? status : isPaused ? 'paused' : 'idle',
    integration: text(integration),
    action: text(action),
    everyMs: typeof everyMs === 'number' && everyMs > 0 ? everyMs : null,
    runs: [...(newest === null ? [] : [newest]), ...earlier].slice(0, MAX_RUNS),
    history: Array.isArray(history) ? 'available' : 'unavailable',
  };
};

export const parseFeeds = (document: string | null): readonly Feed[] | null => {
  if (document === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(document);
  } catch {
    return null;
  }
  const list = record(parsed).feeds;
  if (!Array.isArray(list)) return null;
  return list.flatMap((entry) => parseFeed(entry) ?? []);
};

export async function decryptFeeds(keys: Keys, machine: UiMachineFeeds): Promise<MachineFeeds> {
  const feeds =
    machine.feeds === null
      ? []
      : parseFeeds(
          await attempt(
            keys,
            bindings.machineDocument('machine.feeds', machine.name),
            machine.feeds,
          ),
        );
  return {
    name: machine.name,
    feeds: feeds ?? [],
    requests: machine.feedRequests,
    readable: feeds !== null,
  };
}

export const requestKey = (action: FeedAction, id: string): string => `${action}:${id}`;
