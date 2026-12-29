import type { UiUpdateJob, UiUpdateResult, UiUpdateState, UiUpdateTask } from '@rumo/contract';

import { agoText, dayText, parseTime } from '../time/format.js';

const DAY = 24 * 60 * 60 * 1000;
export const SILENT_TOO_LONG_MS = 4 * 60 * 1000;

const BEFORE_STOP: ReadonlySet<UiUpdateJob['step']> = new Set(['queued', 'downloading', 'waiting']);

export const canStillCancel = (job: UiUpdateJob): boolean => BEFORE_STOP.has(job.step);

// The app can stop the API before any read reports `stopping`, so a job with nothing left to wait for counts too.
export const mayBeRestarting = (job: UiUpdateJob): boolean =>
  !BEFORE_STOP.has(job.step) || job.when === 'now' || job.waitingFor.length === 0;

export type FirstCard =
  | { readonly kind: 'latest' }
  | { readonly kind: 'ready'; readonly to: string }
  | { readonly kind: 'queued'; readonly job: UiUpdateJob }
  | { readonly kind: 'working'; readonly job: UiUpdateJob }
  | { readonly kind: 'failed'; readonly result: UiUpdateResult };

const didNotWork = (state: UiUpdateState, result: UiUpdateResult): boolean =>
  (result.outcome === 'failed' || result.outcome === 'went-back') && result.to !== state.installed;

export function firstCard(state: UiUpdateState): FirstCard {
  const { job, result } = state;
  const latest = state.latest.server;
  if (job !== null) {
    const queued = canStillCancel(job) && job.when === 'idle' && job.waitingFor.length > 0;
    return { kind: queued ? 'queued' : 'working', job };
  }
  if (
    result !== null &&
    didNotWork(state, result) &&
    (latest === null || latest === result.to || result.back)
  )
    return { kind: 'failed', result };
  return latest === null ? { kind: 'latest' } : { kind: 'ready', to: latest };
}

export interface Step {
  readonly label: string;
  readonly state: 'done' | 'current' | 'pending';
}

const STEP_AT: Readonly<Record<UiUpdateJob['step'], number | null>> = {
  queued: 0,
  downloading: 0,
  waiting: 1,
  stopping: 1,
  copying: 1,
  replacing: 2,
  starting: 2,
  returning: 3,
  unknown: null,
};

const STARTING_AT = 2;

export function updateSteps(job: UiUpdateJob, tasks: number, silent: boolean): readonly Step[] {
  const labels = [
    'Downloaded and checked',
    tasks === 0
      ? 'Copied the data'
      : `Paused ${tasks === 1 ? '1 task' : `${tasks} tasks`} and copied the data`,
    `Starting version ${job.to}`,
    ...(tasks === 0 ? [] : ['Checking that the tasks came back']),
  ];
  const heard = STEP_AT[job.step];
  const reached = silent ? Math.max(heard ?? 0, STARTING_AT) : heard;
  const current = reached === null ? null : Math.min(reached, labels.length - 1);
  return labels.map((label, index) => ({
    label,
    state: current === null || index > current ? 'pending' : index === current ? 'current' : 'done',
  }));
}

export const whenText = (iso: string, now: number): string => {
  const at = parseTime(iso);
  if (at === null) return 'at an unknown time';
  const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return `today at ${time}`;
  if (day === new Date(now - DAY).toDateString()) return `yesterday at ${time}`;
  return `${dayText(at)} at ${time}`;
};

export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const fullSentence = (text: string): string =>
  /[.!?]$/.test(text) ? sentence(text) : `${sentence(text)}.`;

export function checkedText(state: UiUpdateState, now: number): string {
  if (state.checking) return 'Checking…';
  const check = state.lastCheck;
  if (check === null) return 'Not checked yet';
  if (!check.ok) {
    const good = check.goodAt === null ? '' : ` Last checked ${whenText(check.goodAt, now)}.`;
    return `Could not check.${good}`;
  }
  const at = parseTime(check.at);
  return at === null ? 'Checked' : `Checked ${agoText(at, now)}`;
}

export const runningTasks = (count: number): string =>
  count === 1 ? '1 running task is' : `${count} running tasks are`;

export const pausedAndContinued = (count: number): string =>
  `${runningTasks(count)} paused and ${count === 1 ? 'continues' : 'continue'} after the restart.`;

export function resultSummary(tasks: readonly UiUpdateTask[]): string {
  const total = tasks.length;
  if (total === 0) return 'No task was running';
  const missing = tasks.filter((task) => task.state === 'missing').length;
  if (missing > 0)
    return total === 1
      ? 'The task that was running did not come back'
      : `${missing} of ${total} tasks did not come back`;
  const came = tasks.filter((task) => task.state === 'back' || task.state === 'moved-on').length;
  const were = total === 1 ? '1 task was running' : `${total} tasks were running`;
  if (came < total) return were;
  if (total === 1) return `${were} and it came back`;
  return `${were} and ${total === 2 ? 'both' : 'all'} came back`;
}

export function resultTitle(result: UiUpdateResult): string {
  const { outcome, back, from, to } = result;
  if (outcome === 'updated')
    return back ? `Went back from ${from} to ${to}` : `Updated from ${from} to ${to}`;
  if (outcome === 'failed')
    return back ? `Going back to ${to} did not work` : `Version ${to} was not installed`;
  if (outcome === 'went-back') return `Version ${to} did not start`;
  return `The update to version ${to} ended in a way this page does not know`;
}

export const failedResult = (state: UiUpdateState): UiUpdateResult | null =>
  state.result !== null && didNotWork(state, state.result) ? state.result : null;

export function waitedADay(state: UiUpdateState, now: number): UiUpdateJob | null {
  const { job } = state;
  if (job === null || job.when !== 'idle' || !canStillCancel(job)) return null;
  const queued = parseTime(job.queuedAt);
  return queued !== null && now - queued > DAY ? job : null;
}
