import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { isRecord } from '../domain/values.js';
import { writeAtomic } from '../profile/files.js';
import type { ProfileDirs } from '../profile/paths.js';

export interface FeedCounts {
  readonly listed: number;
  readonly created: number;
  readonly requeued: number;
  readonly rescheduled: number;
  readonly closed: number;
  readonly failed: number;
}

export type FeedOutcome = 'created' | 'requeued' | 'rescheduled' | 'closed';

export interface FeedTaskRef {
  readonly id: string;
  readonly outcome: FeedOutcome;
}

export interface FeedRun {
  readonly startedAt?: string;
  readonly at: string;
  readonly ok: boolean;
  readonly error: string | null;
  readonly counts: FeedCounts;
  readonly tasks?: readonly FeedTaskRef[];
}

export interface FeedState {
  readonly paused: boolean;
  readonly last: FeedRun | null;
  readonly items: Readonly<Record<string, string>>;
  readonly runRequestedAt?: string;
  readonly history: readonly FeedRun[];
}

export const MAX_RUN_TASKS = 20;
export const HISTORY_MAX = 9;
export const LAST_ERROR_MAX = 300;
export const HISTORY_ERROR_MAX = 120;

const EMPTY: FeedState = { paused: false, last: null, items: {}, history: [] };

const file = (dirs: ProfileDirs, name: string): string =>
  path.join(dirs.state, 'feeds', `${name}.json`);

export function readFeedState(dirs: ProfileDirs, name: string): FeedState {
  const target = file(dirs, name);
  if (!existsSync(target)) return EMPTY;
  try {
    const raw: unknown = JSON.parse(readFileSync(target, 'utf8'));
    if (!isRecord(raw)) return EMPTY;
    return {
      paused: raw.paused === true,
      last: isRecord(raw.last) ? (raw.last as unknown as FeedRun) : null,
      items: isRecord(raw.items) ? (raw.items as Record<string, string>) : {},
      history: Array.isArray(raw.history)
        ? (raw.history as unknown[])
            .filter((entry): entry is FeedRun => isRecord(entry) && typeof entry.at === 'string')
            .slice(0, HISTORY_MAX)
        : [],
      ...(typeof raw.runRequestedAt === 'string' ? { runRequestedAt: raw.runRequestedAt } : {}),
    };
  } catch {
    return EMPTY;
  }
}

export const cutText = (text: string, max: number): string =>
  text.length > max ? text.slice(0, max) : text;

export function nextFeedState(
  state: FeedState,
  run: FeedRun,
  items: Readonly<Record<string, string>>,
): FeedState {
  const earlier = state.last === null ? [] : [archived(state.last)];
  return {
    paused: state.paused,
    last: run,
    items,
    history: [...earlier, ...state.history].slice(0, HISTORY_MAX),
  };
}

export function withoutTasks(run: FeedRun): FeedRun {
  return Object.fromEntries(
    Object.entries(run).filter(([key]) => key !== 'tasks'),
  ) as unknown as FeedRun;
}

function archived(run: FeedRun): FeedRun {
  const rest = withoutTasks(run);
  return {
    ...rest,
    error: run.error === null ? null : cutText(run.error, HISTORY_ERROR_MAX),
  };
}

export function writeFeedState(dirs: ProfileDirs, name: string, state: FeedState): void {
  mkdirSync(path.join(dirs.state, 'feeds'), { recursive: true, mode: 0o700 });
  writeAtomic(file(dirs, name), `${JSON.stringify(state, null, 2)}\n`, 0o600);
}

export function discardFeedState(dirs: ProfileDirs, name: string): void {
  rmSync(file(dirs, name), { force: true });
}
