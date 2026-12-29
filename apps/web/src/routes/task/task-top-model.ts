import { agoText, eventTimeText, inText, parseTime } from '../../time/format.js';
import { QUIET_AFTER_MS } from '../board/badges.js';
import { untilText } from './action-model.js';
import { parseServerEvent } from './server-event-model.js';
import { unmetOf, type TaskView, type ThreadEntry } from './task-model.js';

const FAR_START_MS = 12 * 60 * 60_000;

export interface TopTime {
  readonly text: string;
  readonly at: number | null;
  readonly dot?: 'live' | 'quiet';
}

export type TopTagKind =
  | 'question'
  | 'proposed'
  | 'started-by-agent'
  | 'auto-done'
  | 'watches'
  | 'repeat'
  | 'borrowed'
  | 'paused';

export interface TopTag {
  readonly kind: TopTagKind;
  readonly label: string;
  readonly title?: string;
}

const DAY_MS = 24 * 60 * 60_000;

export function momentText(at: number, now: number): string {
  const yesterday = new Date(now - DAY_MS).toDateString() === new Date(at).toDateString();
  return yesterday ? `yesterday ${eventTimeText(at, at)}` : eventTimeText(at, now);
}

const START_TIME = /^Start time set to (\d{4}-\S+Z)\.$/u;

export function eventText(body: string, now: number): string {
  const at = parseTime(START_TIME.exec(body)?.[1] ?? null);
  if (at !== null) return `Start time set to ${momentText(at, now)}.`;
  return body.replace(/^rumo: (\w)/u, (_, first: string) => first.toUpperCase());
}

const lastTimeOf = (
  thread: readonly ThreadEntry[],
  matches: (entry: ThreadEntry) => boolean,
): number | null => parseTime(thread.findLast(matches)?.note.createdAt ?? null);

const movedToNeedsMe = ({ note, body }: ThreadEntry): boolean => {
  const event = note.author === 'server' ? parseServerEvent(body ?? '') : null;
  return event?.type === 'moved' && event.to === 'needs-me';
};

const closedByServer = ({ note, body }: ThreadEntry): boolean =>
  note.author === 'server' && /^Closed/u.test(body ?? '');

const reportedByRun = ({ note }: ThreadEntry): boolean =>
  note.author === 'agent' || note.author === 'system';

const agoOf = (word: string, at: number | null, now: number): TopTime | null =>
  at === null ? null : { text: `${word} ${agoText(at, now)}`, at };

export const closedAtOf = (view: Pick<TaskView, 'task' | 'thread'>): number | null =>
  lastTimeOf(view.thread, closedByServer) ?? parseTime(view.task.updatedAt);

export function topTimeOf(
  view: Pick<TaskView, 'task' | 'thread' | 'dependencies'>,
  now: number,
): TopTime | null {
  const { task, thread } = view;
  if (task.closed) return agoOf('closed', closedAtOf(view), now);
  if (task.status === 'needs-me') {
    const since =
      lastTimeOf(thread, movedToNeedsMe) ??
      lastTimeOf(thread, reportedByRun) ??
      parseTime(task.updatedAt);
    return agoOf('since', since, now);
  }
  if (task.status === 'running') {
    if (task.stopRequested === true) return { text: 'Stopping', at: null };
    const at = parseTime(task.lastActiveAt);
    if (at === null) return { text: 'no activity yet', at: null, dot: 'live' };
    return {
      text: `active ${agoText(at, now)}`,
      at,
      dot: now - at < QUIET_AFTER_MS ? 'live' : 'quiet',
    };
  }
  if (task.status === 'waiting') {
    const at = parseTime(task.wakeAt);
    const wakes = at === null ? null : inText(at, now);
    return wakes === null
      ? null
      : { text: `${task.waitCheck ? 'checks, ' : ''}wakes ${wakes}`, at };
  }
  if (task.status === 'todo') {
    const waits = unmetOf(view).length > 0;
    const at = parseTime(task.notBefore);
    if (at === null || at <= now) return { text: waits ? 'waits' : 'queued', at: null };
    const starts = at - now > FAR_START_MS ? untilText(at, now) : inText(at, now);
    return { text: `${waits ? 'waits, ' : ''}starts ${starts}`, at };
  }
  return null;
}

export function topTagsOf(view: Pick<TaskView, 'task' | 'watches'>): readonly TopTag[] {
  const { task, watches } = view;
  const tags: TopTag[] = [];
  if (task.openQuestion) tags.push({ kind: 'question', label: 'Question' });
  if (task.proposed) {
    tags.push({ kind: 'proposed', label: 'Proposed', title: 'Proposed by an agent' });
  }
  if (task.createdBy === 'agent' && !task.proposed) {
    tags.push({ kind: 'started-by-agent', label: 'Started by agent' });
  }
  if (task.autoDone) {
    tags.push({
      kind: 'auto-done',
      label: 'Auto-done',
      title: 'Its agent may move it to Done when it judges every acceptance criterion met',
    });
  }
  if (watches.length > 0) {
    tags.push({
      kind: 'watches',
      label: watches.length === 1 ? '1 watch' : `${watches.length} watches`,
    });
  }
  if (task.scheduleId !== null) tags.push({ kind: 'repeat', label: 'Repeat' });
  if (task.status === 'running' && task.borrowed) {
    tags.push({ kind: 'borrowed', label: 'Borrowed', title: "Running in another lane's slot" });
  }
  if (task.status === 'todo' && task.paused) tags.push({ kind: 'paused', label: 'Paused' });
  return tags;
}

const STOP_MOMENT_MS = 1_000;

// Stop & send stores its message and the stop in one transaction, and the wire names no stop message.
export function stopNoteOf(view: Pick<TaskView, 'task' | 'thread'>): string | null {
  const last = view.thread.findLast(({ note }) => note.author === 'user')?.note;
  if (view.task.stopRequested !== true || last === undefined) return null;
  const stoppedAt = parseTime(view.task.updatedAt);
  const sentAt = parseTime(last.createdAt);
  if (stoppedAt === null || sentAt === null) return null;
  return Math.abs(stoppedAt - sentAt) <= STOP_MOMENT_MS ? last.id : null;
}

// The server deletes the transcript of a closed task after this many days and sends no date for it.
const CLOSED_TRANSCRIPT_DAYS = 14;

export function closedNote(
  view: Pick<TaskView, 'task' | 'thread'>,
  runs: number | null,
  now: number,
): string | null {
  const { task } = view;
  const closedAt = closedAtOf(view);
  if (!task.closed) return null;
  const deletedAt = closedAt === null ? null : closedAt + CLOSED_TRANSCRIPT_DAYS * DAY_MS;
  const deletedIn = deletedAt === null ? null : inText(deletedAt, now);
  const transcript =
    runs !== null && runs > 0 && deletedIn !== null
      ? `Transcript is deleted ${deletedIn}.`
      : runs === 0 && task.started && deletedIn === null && deletedAt !== null
        ? `Transcript deleted ${CLOSED_TRANSCRIPT_DAYS} days after the task closed.`
        : null;
  const next = task.started && task.next === 'fresh' ? 'The next run starts fresh.' : null;
  const parts = [transcript, next].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(' ');
}
