import type { UiUpdateJob, UiUpdateResult, UiUpdateState, UiUpdateTask } from '@rumo/contract';

import { agoText, dayText, parseTime } from '../time/format.js';

const DAY = 24 * 60 * 60 * 1000;
export const SILENT_TOO_LONG_MS = 4 * 60 * 1000;

const BEFORE_STOP: ReadonlySet<UiUpdateJob['step']> = new Set(['queued', 'downloading', 'waiting']);

export const canStillCancel = (job: UiUpdateJob): boolean => BEFORE_STOP.has(job.step);

// The app can stop the API before any read reports `stopping`, so a job with nothing left to wait for counts too.
export const mayBeRestarting = (job: UiUpdateJob): boolean =>
  !BEFORE_STOP.has(job.step) || job.when === 'now' || job.waitingFor.length === 0;

export const stopsAll = (state: UiUpdateState): boolean =>
  state.blocked !== null && state.blocked.stops !== 'auto';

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

const pausing = (tasks: number | null): string => {
  if (tasks === null) return 'the tasks on this Mac';
  return tasks === 1 ? '1 task' : `${tasks} tasks`;
};

// `tasks` is null when the page cannot tell how many of the running tasks are on this Mac.
export function updateSteps(
  job: UiUpdateJob,
  tasks: number | null,
  silent: boolean,
): readonly Step[] {
  const labels = [
    { doing: 'Downloading and checking', done: 'Downloaded and checked' },
    tasks === 0
      ? { doing: 'Copying the data', done: 'Copied the data' }
      : {
          doing: `Pausing ${pausing(tasks)} and copying the data`,
          done: `Paused ${pausing(tasks)} and copied the data`,
        },
    { doing: `Starting version ${job.to}`, done: `Started version ${job.to}` },
    ...(tasks === 0
      ? []
      : [
          {
            doing: 'Checking that the tasks came back',
            done: 'Checked that the tasks came back',
          },
        ]),
  ];
  const heard = STEP_AT[job.step];
  const reached = silent ? Math.max(heard ?? 0, STARTING_AT) : heard;
  const current = reached === null ? null : Math.min(reached, labels.length - 1);
  return labels.map(({ doing, done }, index) => {
    if (current === null || index > current) return { label: doing, state: 'pending' };
    return index === current ? { label: doing, state: 'current' } : { label: done, state: 'done' };
  });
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

export function pausedAndContinued(count: number | null): string {
  if (count === null)
    return 'The tasks running on this Mac are paused and continue after the restart.';
  return count === 1
    ? '1 running task is paused and continues after the restart.'
    : `${count} running tasks are paused and continue after the restart.`;
}

const TRUST: Readonly<Record<UiUpdateState['trust'], string>> = {
  signature: 'Downloads are signed.',
  checksum: 'Downloads are checked by checksum, not signed.',
  unknown: 'This page does not know how downloads are checked.',
};

export function footnote(state: UiUpdateState, now: number): string {
  const card = firstCard(state).kind;
  // These two first cards have no line that says when the server was last looked at.
  const checked =
    card === 'queued' || card === 'failed' ? `${fullSentence(checkedText(state, now))} ` : '';
  return `${checked}${TRUST[state.trust]}`;
}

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
