import type { UiUpdateJob, UiUpdateResult, UiUpdateState, UiUpdateTask } from '@rumo/contract';

import { agoText, dayText, parseTime } from '../time/format.js';

const DAY = 24 * 60 * 60 * 1000;
export const SILENT_TOO_LONG_MS = 4 * 60 * 1000;

const BEFORE_STOP: ReadonlySet<UiUpdateJob['step']> = new Set(['queued', 'downloading', 'waiting']);

export const canStillCancel = (job: UiUpdateJob): boolean => BEFORE_STOP.has(job.step);

export const isWeb = (of: { readonly kind: UiUpdateJob['kind'] }): boolean => of.kind === 'web';

export const UPDATING_TEXT = 'Rumo Server is updating. It comes back in a moment.';

// The app can stop the API before any read reports `stopping`, so a job with nothing left to wait for counts too.
export const mayBeRestarting = (job: UiUpdateJob): boolean =>
  !isWeb(job) && (!BEFORE_STOP.has(job.step) || job.when === 'now' || job.waitingFor.length === 0);

export const stopsAll = (state: UiUpdateState): boolean =>
  state.blocked !== null && state.blocked.stops !== 'auto';

export type FirstCard =
  | { readonly kind: 'latest' }
  | { readonly kind: 'ready'; readonly to: string; readonly part: 'server' | 'web' }
  | { readonly kind: 'queued'; readonly job: UiUpdateJob }
  | { readonly kind: 'working'; readonly job: UiUpdateJob }
  | { readonly kind: 'failed'; readonly result: UiUpdateResult };

export const installedWebOf = (state: UiUpdateState): string =>
  state.installedWeb ?? state.installed;

const didNotWork = (state: UiUpdateState, result: UiUpdateResult): boolean =>
  (result.outcome === 'failed' || result.outcome === 'went-back') &&
  result.to !== (isWeb(result) ? installedWebOf(state) : state.installed);

// A newer version than the one that failed has its own card.
const stillTheLatest = (state: UiUpdateState, result: UiUpdateResult): boolean => {
  const { server, web } = state.latest;
  if (isWeb(result)) return server === null && (web === null || web === result.to || result.back);
  return server === null || server === result.to || result.back;
};

export function firstCard(state: UiUpdateState): FirstCard {
  const { job, result } = state;
  const { server, web, webWithServer } = state.latest;
  if (job !== null) {
    const queued = canStillCancel(job) && job.when === 'idle' && job.waitingFor.length > 0;
    return { kind: queued ? 'queued' : 'working', job };
  }
  if (result !== null && didNotWork(state, result) && stillTheLatest(state, result))
    return { kind: 'failed', result };
  if (server !== null) return { kind: 'ready', to: server, part: 'server' };
  if (web !== null && webWithServer !== true) return { kind: 'ready', to: web, part: 'web' };
  return { kind: 'latest' };
}

export const comesWithServer = (state: UiUpdateState): boolean =>
  state.latest.web !== null && state.latest.webWithServer === true;

export interface BackTarget {
  readonly part: 'server' | 'web';
  readonly to: string;
}

// While the browser client can go back, `back` takes only that back.
export function goBackTarget(state: UiUpdateState): BackTarget | null {
  const web = state.canGoBackWeb ?? null;
  if (web !== null) return { part: 'web', to: web };
  return state.canGoBack === null ? null : { part: 'server', to: state.canGoBack };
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

const marked = (
  labels: readonly { readonly doing: string; readonly done: string }[],
  current: number | null,
): readonly Step[] =>
  labels.map(({ doing, done }, index) => {
    if (current === null || index > current) return { label: doing, state: 'pending' };
    return index === current ? { label: doing, state: 'current' } : { label: done, state: 'done' };
  });

const webSteps = (job: UiUpdateJob): readonly Step[] => {
  const heard = STEP_AT[job.step];
  return marked(
    [
      { doing: 'Downloading and checking', done: 'Downloaded and checked' },
      { doing: 'Replacing the browser client', done: 'Replaced the browser client' },
    ],
    heard === null ? null : Math.min(heard, 1),
  );
};

// `tasks` is null when the page cannot tell how many of the running tasks are on this Mac.
export function updateSteps(
  job: UiUpdateJob,
  tasks: number | null,
  silent: boolean,
): readonly Step[] {
  if (isWeb(job)) return webSteps(job);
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
  return marked(labels, current);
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

export const sentence = (text: string): string =>
  text.startsWith('macOS') ? text : text.charAt(0).toUpperCase() + text.slice(1);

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

export const trustText = (state: UiUpdateState): string => TRUST[state.trust];

// The label of the button that does this update by hand, as the card shows it now.
export function byHandLabel(state: UiUpdateState, tasksRun: boolean): string {
  const card = firstCard(state);
  if (card.kind === 'failed') return 'Try again';
  return card.kind === 'ready' && card.part === 'server' && !tasksRun ? 'Update' : 'Update now';
}

export interface SwitchReason {
  readonly text: string;
  readonly muted: boolean;
}

export const APP_MANAGEMENT_ABOVE_TEXT =
  'It does not update by itself until you have done what the card above says.';
export const triedAgainText = (version: string): string =>
  `Version ${version} is tried again after the next check.`;
export const heldText = (version: string): string =>
  `Version ${version} is not tried again by itself. A newer version installs by itself.`;

const APP_MANAGEMENT = 'app-management';

const warning = (text: string): SwitchReason => ({ text, muted: false });
const quiet = (text: string): SwitchReason => ({ text, muted: true });

function blockedReason(
  state: UiUpdateState,
  blocked: NonNullable<UiUpdateState['blocked']>,
  button: string,
): SwitchReason {
  const version = state.latest.server;
  const own = fullSentence(blocked.message);
  const byHand = version === null ? 'When the next version is ready, update once by hand' : null;
  switch (blocked.code) {
    case 'keychain':
      return warning(
        `macOS would ask for permission to read the worker's keys. ${byHand === null ? `Press ${button} once` : byHand} while you are at the Mac, and choose Always Allow.`,
      );
    case APP_MANAGEMENT:
      return warning(
        `macOS does not let Rumo Server replace itself yet. On the Mac, open System Settings, Privacy & Security, App Management, and turn on Rumo Server. ${byHand === null ? `Then press ${button} once` : byHand}: turning it on is not enough.`,
      );
    case 'first-by-hand':
      return warning(
        `The first update needs you at the Mac, because macOS may ask for permission. ${byHand === null ? `Press ${button} once while you are there` : byHand}. After that it updates by itself.`,
      );
    case 'went-back':
      return warning(
        `The last update of the server did not work, so newer versions wait for you. ${byHand === null ? `Press ${button} while you can watch it` : byHand}, or turn this off and on again.`,
      );
    case 'disk':
      return warning(`${own} Free some space on the Mac. It then installs after the next check.`);
    case 'needs-keychain':
      return warning(
        version === null
          ? own
          : `Version ${version} needs you at the Mac: macOS asks for permission to read the worker's keys. Press ${button} while you are there, and choose Always Allow.`,
      );
    case 'tried':
      return quiet(
        version === null
          ? own
          : `The update to ${version} did not work, so it is not tried again by itself. A newer version installs by itself.`,
      );
    case 'cancelled':
      return quiet(
        version === null
          ? own
          : `You cancelled the update to ${version}. A newer version installs by itself.`,
      );
    default:
      return warning(own);
  }
}

function afterFailure(state: UiUpdateState): SwitchReason | null {
  const card = firstCard(state);
  if (card.kind !== 'failed' || isWeb(card.result) || card.result.back) return null;
  const { to } = card.result;
  if (state.latest.server !== to) return null;
  return quiet(state.held.includes(to) ? heldText(to) : triedAgainText(to));
}

// Why the switch does not do the update on offer, and what to do about it.
export function switchReason(state: UiUpdateState, button: string): SwitchReason | null {
  const { blocked, job } = state;
  // A reason that stops every update is said once, in the first card.
  if (stopsAll(state) || (job !== null && !canStillCancel(job))) return null;
  const card = firstCard(state);
  if (card.kind === 'failed' && card.result.code === APP_MANAGEMENT)
    return warning(APP_MANAGEMENT_ABOVE_TEXT);
  if (blocked !== null) return blockedReason(state, blocked, button);
  return job === null ? afterFailure(state) : null;
}

export function cannotInstall(
  state: UiUpdateState,
): { readonly version: string; readonly code: string } | null {
  const { auto, job, blocked } = state;
  const version = state.latest.server;
  if (auto !== true || version === null || job !== null || blocked === null) return null;
  // The failure notice tells of a try, and a cancel was his own choice.
  if (blocked.code === 'tried' || blocked.code === 'cancelled') return null;
  const failed = failedResult(state);
  // Closing the notice of that failure must not open this one.
  if (failed !== null && !isWeb(failed) && failed.to === version) return null;
  return { version, code: blocked.code };
}

export function wentBackText(state: UiUpdateState): string | null {
  const card = firstCard(state);
  if (card.kind !== 'ready') return null;
  const held = card.part === 'web' ? (state.heldWeb ?? []) : state.held;
  if (!held.includes(card.to)) return null;
  return state.auto === true
    ? 'You went back from this version, so it does not install by itself.'
    : 'You went back from this version.';
}

// A button under the title of one part names the other part when it goes that one back.
export function goBackLabel(result: UiUpdateResult, target: BackTarget): string {
  if (isWeb(result) === (target.part === 'web')) return target.to;
  return target.part === 'web' ? `browser client ${target.to}` : `server ${target.to}`;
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

function webResultTitle({ outcome, back, from, to }: UiUpdateResult): string {
  if (outcome === 'updated')
    return back
      ? `Went back to version ${to} of the browser client`
      : `Updated the browser client from ${from} to ${to}`;
  if (outcome === 'failed')
    return back
      ? `Going back to browser client ${to} did not work`
      : `Version ${to} of the browser client was not installed`;
  if (outcome === 'went-back') return `Version ${to} of the browser client did not start`;
  return `The browser client update to version ${to} ended in a way this page does not know`;
}

export function resultTitle(result: UiUpdateResult): string {
  const { outcome, back, from, to } = result;
  if (isWeb(result)) return webResultTitle(result);
  if (outcome === 'updated')
    return back ? `Went back from ${from} to ${to}` : `Updated from ${from} to ${to}`;
  if (outcome === 'failed')
    return back ? `Going back to ${to} did not work` : `Version ${to} was not installed`;
  if (outcome === 'went-back') return `Version ${to} did not work`;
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
