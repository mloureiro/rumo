import { PRIORITIES, TASK_STATUSES, taskId, type Priority, type TaskStatus } from '@rumo/contract';

import { isWakeText } from '../../tasks/failure.js';

export type ServerEvent =
  | { readonly type: 'moved'; readonly from: TaskStatus; readonly to: TaskStatus }
  | { readonly type: 'priority'; readonly from: Priority; readonly to: Priority }
  | { readonly type: 'follow-up-started'; readonly id: string };

const oneOf = (values: readonly string[]): string => `(${values.join('|')})`;

const MOVED = new RegExp(`^Moved from ${oneOf(TASK_STATUSES)} to ${oneOf(TASK_STATUSES)}[.]$`, 'u');
const PRIORITY_CHANGED = new RegExp(
  `^Priority ${oneOf(PRIORITIES)} → ${oneOf(PRIORITIES)}[.]$`,
  'u',
);
const FOLLOW_UP_STARTED = /^Follow-up (\S+) started by itself[.]$/u;

export function parseServerEvent(body: string): ServerEvent | null {
  const moved = MOVED.exec(body);
  const fromStatus = TASK_STATUSES.find((status) => status === moved?.[1]);
  const toStatus = TASK_STATUSES.find((status) => status === moved?.[2]);
  if (fromStatus !== undefined && toStatus !== undefined) {
    return { type: 'moved', from: fromStatus, to: toStatus };
  }
  const changed = PRIORITY_CHANGED.exec(body);
  const fromPriority = PRIORITIES.find((priority) => priority === changed?.[1]);
  const toPriority = PRIORITIES.find((priority) => priority === changed?.[2]);
  if (fromPriority !== undefined && toPriority !== undefined) {
    return { type: 'priority', from: fromPriority, to: toPriority };
  }
  const started = taskId.safeParse(FOLLOW_UP_STARTED.exec(body)?.[1]);
  if (started.success) return { type: 'follow-up-started', id: started.data };
  return null;
}

export type EventKind =
  | { readonly moved: TaskStatus }
  | 'failure'
  | 'stop'
  | 'pause'
  | 'priority'
  | 'follow-up'
  | 'done'
  | 'closed'
  | 'reopened'
  | 'rerun'
  | 'clock'
  | 'woken'
  | 'watch'
  | 'resumed'
  | 'note'
  | 'edited'
  | 'other';

const SERVER_EVENTS: readonly (readonly [RegExp, EventKind])[] = [
  [/^Marked done[.]$/u, 'done'],
  [/^Closed/u, 'closed'],
  [/^Reopened[.]$/u, 'reopened'],
  [/^Queued for a fresh run[.]$/u, 'rerun'],
  [/^Start time /u, 'clock'],
  [/^Wait ended/u, 'woken'],
  [/^Your message reached/u, 'resumed'],
];

const WORKER_PAUSE = /^(?:Paused on |rumo: paused)/u;

const WORKER_STARTED = /^Started in the /u;

export function eventKindOf(author: string, body: string, noteKind = 'event'): EventKind {
  if (author === 'user') return 'edited';
  const event = parseServerEvent(body);
  if (event?.type === 'moved') return { moved: event.to };
  if (event?.type === 'priority') return 'priority';
  if (event?.type === 'follow-up-started') return 'follow-up';
  const known = SERVER_EVENTS.find(([pattern]) => pattern.test(body));
  if (author === 'server') return known?.[1] ?? 'other';
  if (body.trim() === 'Stopped by you.') return 'stop';
  if (WORKER_PAUSE.test(body)) return 'pause';
  if (isWakeText(body)) return 'watch';
  if (WORKER_STARTED.test(body)) return 'other';
  if (noteKind !== 'event') return 'note';
  return 'failure';
}
