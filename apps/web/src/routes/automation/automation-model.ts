import { agoText, parseTime } from '../../time/format.js';
import type { Feed, FeedOutcome, FeedRunView, FeedTaskRef, MachineFeeds } from './feed-model.js';
import type { ScheduleView } from './schedule-model.js';

export const ALL_MACHINES = 'All machines';
export const MACHINE_PARAM = 'machine';
export const VIEW_PARAM = 'view';
export const FEEDS_HREF = `/automation?${VIEW_PARAM}=feeds`;

export type AutomationView = 'schedules' | 'feeds';

export const viewOf = (value: string | null): AutomationView =>
  value === 'feeds' ? 'feeds' : 'schedules';

export function carryQuery(href: string, search: string): { pathname: string; search: string } {
  const [pathname = href, own] = href.split('?');
  const query = new URLSearchParams(search);
  query.delete('tab');
  for (const [name, value] of new URLSearchParams(own)) query.set(name, value);
  return { pathname, search: query.toString() };
}

export interface MachineOption {
  readonly name: string;
  readonly online: boolean | null;
}

export function machineOptions(
  machines: readonly { readonly name: string; readonly online: boolean | null }[],
  schedules: readonly ScheduleView[],
  feeds: readonly MachineFeeds[],
  chosen: string | null,
): readonly MachineOption[] {
  const known = new Map<string, boolean | null>(
    machines.map((machine) => [machine.name, machine.online]),
  );
  const others = [
    ...schedules.flatMap((schedule) => schedule.wire.machine ?? []),
    ...feeds.map((machine) => machine.name),
    ...(chosen === null ? [] : [chosen]),
  ];
  for (const name of others) if (!known.has(name)) known.set(name, null);
  return [...known]
    .map(([name, online]) => ({ name, online }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface ScheduleGroup {
  readonly kind: 'all' | 'pinned' | 'any';
  readonly schedules: readonly ScheduleView[];
}

export function scheduleGroups(
  schedules: readonly ScheduleView[],
  machine: string | null,
): readonly ScheduleGroup[] {
  if (machine === null) return schedules.length === 0 ? [] : [{ kind: 'all', schedules }];
  const pinned = schedules.filter((schedule) => schedule.wire.machine === machine);
  const any = schedules.filter((schedule) => schedule.wire.machine === null);
  return [
    ...(pinned.length === 0 ? [] : [{ kind: 'pinned' as const, schedules: pinned }]),
    ...(any.length === 0 ? [] : [{ kind: 'any' as const, schedules: any }]),
  ];
}

export function feedGroups(
  machines: readonly MachineFeeds[],
  machine: string | null,
): readonly MachineFeeds[] {
  return machines.filter((group) =>
    machine === null
      ? group.feeds.length > 0 || !group.readable
      : group.name === machine && (group.feeds.length > 0 || !group.readable),
  );
}

export const scheduleCount = (
  count: number,
  project: string | null,
  machine: string | null,
): string =>
  `${count}${project === null ? '' : ` in ${project}`}${
    machine === null ? '' : ` that ${machine} may run`
  }`;

export const feedCount = (groups: readonly MachineFeeds[], machine: string | null): string => {
  const total = groups.reduce((sum, group) => sum + group.feeds.length, 0);
  if (machine !== null) return `${total} on ${machine}`;
  const hosts = groups.filter((group) => group.feeds.length > 0).length;
  return `${total} on ${hosts} ${hosts === 1 ? 'machine' : 'machines'}`;
};

export const emptySchedulesTitle = (machine: string, project: string | null): string =>
  `Nothing is pinned to ${machine}${project === null ? '' : ` in ${project}`}`;

export const emptyFeedsTitle = (machine: string): string => `${machine} has no feeds`;

export const hasNoPinned = (groups: readonly ScheduleGroup[]): boolean =>
  groups.every((group) => group.kind !== 'pinned');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (value: number): string => String(value).padStart(2, '0');

const dayStart = (time: number): number => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

export function runWhen(run: FeedRunView, now: number): { absolute: string; relative: string } {
  const at = parseTime(run.startedAt ?? run.at) ?? now;
  const date = new Date(at);
  const clock = `${two(date.getHours())}:${two(date.getMinutes())}`;
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Yesterday'
        : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return { absolute: `${day} ${clock}`, relative: agoText(at, now) };
}

export type RunState = 'ok' | 'failed' | 'invalid';

export const runState = (run: FeedRunView): RunState =>
  run.invalid ? 'invalid' : run.ok ? 'ok' : 'failed';

export interface RunSummary {
  readonly state: RunState | 'never';
  readonly text: string;
}

export function lastRunSummary(feed: Feed, now: number): RunSummary {
  const [newest] = feed.runs;
  if (newest === undefined) return { state: 'never', text: 'Never run' };
  const state = runState(newest);
  const ago = agoText(parseTime(newest.startedAt ?? newest.at) ?? now, now);
  const outcome = state === 'ok' ? 'OK' : state === 'failed' ? 'failed' : 'invalid';
  return { state, text: `Last run ${ago}, ${outcome}` };
}

export interface CountPart {
  readonly count: number;
  readonly label: string;
}

export function countParts(run: FeedRunView): readonly CountPart[] {
  const { counts } = run;
  return [
    { count: counts.listed, label: 'listed' },
    { count: counts.created, label: 'created' },
    { count: counts.closed, label: 'closed' },
    ...(counts.requeued === 0 ? [] : [{ count: counts.requeued, label: 'requeued' }]),
    ...(counts.rescheduled === 0 ? [] : [{ count: counts.rescheduled, label: 'rescheduled' }]),
    ...(counts.failed === 0 ? [] : [{ count: counts.failed, label: 'failed' }]),
  ];
}

const OUTCOME_LABELS: Readonly<Record<FeedOutcome, string>> = {
  created: 'Created',
  closed: 'Closed',
  requeued: 'Requeued',
  rescheduled: 'Rescheduled',
};

export interface TaskLine {
  readonly outcome: FeedOutcome;
  readonly label: string;
  readonly ids: readonly string[];
}

export function taskLines(tasks: readonly FeedTaskRef[]): readonly TaskLine[] {
  return (Object.keys(OUTCOME_LABELS) as FeedOutcome[]).flatMap((outcome) => {
    const ids = tasks.filter((task) => task.outcome === outcome).map((task) => task.id);
    return ids.length === 0 ? [] : [{ outcome, label: OUTCOME_LABELS[outcome], ids }];
  });
}

export const shortId = (id: string): string => id.slice(0, 8);
