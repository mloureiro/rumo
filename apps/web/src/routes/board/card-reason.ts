import type { OfflineMachine } from '../../components/machines/index.js';
import {
  awayWord,
  stoppedNotRunningSentence,
  stoppedWaitsSentence,
} from '../../components/machines/worker-stop.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { failureOf } from '../../tasks/failure.js';
import { agoText, inText, parseTime } from '../../time/format.js';
import { QUIET_AFTER_MS, waitsTagOf } from './badges.js';

export type ReasonKind =
  | 'question'
  | 'failure'
  | 'preview'
  | 'stopping'
  | 'silent'
  | 'active'
  | 'wakes'
  | 'blocked'
  | 'paused'
  | 'usage-hold'
  | 'slot'
  | 'starts'
  | 'offline';

export type ReasonTone = 'needs-me' | 'danger' | 'warning' | 'running' | 'muted' | 'text';

export type ReasonIcon =
  | 'question'
  | 'locked'
  | 'failure'
  | 'blocked'
  | 'pause'
  | 'usage-hold'
  | 'slot'
  | 'clock'
  | 'offline'
  | 'stopped'
  | 'dot';

export interface CardReason {
  readonly kind: ReasonKind;
  readonly tone: ReasonTone;
  readonly icon: ReasonIcon | null;
  readonly text: string;
  readonly title: string;
  readonly more?: number;
}

export interface ReasonContext {
  readonly now: number;
  readonly usageHoldUntil: number | null;
  readonly offline: OfflineMachine | null;
}

export const UNREADABLE_QUESTION = 'The question cannot be read';
const UNSENT_QUESTION = 'Waits for your answer';

export const offlineSentence = (machine: string, offline: OfflineMachine, now: number): string => {
  const { stopped } = offline;
  if (stopped !== null) {
    return offline.running
      ? stoppedNotRunningSentence(machine, stopped)
      : stoppedWaitsSentence(machine, stopped);
  }
  const seen = offline.lastSeenAt === null ? 'never' : agoText(offline.lastSeenAt, now);
  return `${machine} is offline, last seen ${seen}. This task waits for it.`;
};

const reason = (
  kind: ReasonKind,
  tone: ReasonTone,
  icon: ReasonIcon | null,
  text: string,
  title: string = text,
): CardReason => ({ kind, tone, icon, text, title });

function needsMeReason(card: BoardCard): CardReason | null {
  const { task, note } = card;
  if (task.openQuestion) {
    if (note !== null) return reason('question', 'needs-me', 'question', note);
    return (task.lastNote?.preview ?? null) === null
      ? reason('question', 'needs-me', 'question', UNSENT_QUESTION)
      : reason('question', 'needs-me', 'locked', UNREADABLE_QUESTION);
  }
  const failure = failureOf(task.lastNote, task.status, note);
  if (failure !== null) {
    return reason('failure', 'danger', 'failure', failure.sentence, failure.full);
  }
  return note === null ? null : reason('preview', 'text', null, note);
}

function livenessReason(card: BoardCard, now: number): CardReason {
  const { task } = card;
  const on = task.machine === null ? '' : ` · ${task.machine}`;
  if (task.stopRequested === true) return reason('stopping', 'muted', 'dot', `Stopping${on}`);
  const activeAt = parseTime(task.lastActiveAt);
  if (activeAt === null) return reason('active', 'running', 'dot', `No activity yet${on}`);
  const text = `Active ${agoText(activeAt, now)}${on}`;
  return now - activeAt < QUIET_AFTER_MS
    ? reason('active', 'running', 'dot', text)
    : reason('silent', 'warning', 'dot', text);
}

function waitingReason(card: BoardCard, now: number): CardReason | null {
  const wakesAt = parseTime(card.task.wakeAt);
  const wakesIn = wakesAt === null ? null : inText(wakesAt, now);
  if (wakesIn === null) return null;
  const text = card.task.waitCheck ? `Checks, wakes ${wakesIn}` : `Wakes ${wakesIn}`;
  return reason('wakes', 'muted', 'clock', text);
}

export interface QueuedCard {
  readonly task: Pick<BoardCard['task'], 'status' | 'paused' | 'held' | 'notBefore' | 'machine'>;
  readonly blockers: BoardCard['blockers'];
}

function offlineReason(card: QueuedCard, context: ReasonContext): CardReason | null {
  const { machine } = card.task;
  const { now, offline } = context;
  if (offline === null || machine === null) return null;
  const word = awayWord(offline.stopped);
  return reason(
    'offline',
    'warning',
    word,
    `${machine} is ${word}`,
    offlineSentence(machine, offline, now),
  );
}

export function queuedReason(card: QueuedCard, context: ReasonContext): CardReason | null {
  const { task } = card;
  const { now, usageHoldUntil } = context;
  const waits = waitsTagOf(card);
  if (waits !== null) {
    return {
      ...reason('blocked', 'danger', 'blocked', waits.label, waits.title),
      ...(waits.more === undefined ? {} : { more: waits.more }),
    };
  }
  const queued = task.status === 'todo';
  if (queued && task.paused) {
    const away = context.offline?.overPause === true ? offlineReason(card, context) : null;
    return away ?? reason('paused', 'muted', 'pause', 'Paused');
  }
  const holdEnds = usageHoldUntil === null ? null : inText(usageHoldUntil, now);
  if (queued && holdEnds !== null) {
    return reason('usage-hold', 'warning', 'usage-hold', `Usage hold, ends ${holdEnds}`);
  }
  if (queued && task.held === true) {
    return reason(
      'slot',
      'muted',
      'slot',
      'Waits for a slot',
      'Waits for a slot: its schedule runs at its limit of cards at once',
    );
  }
  const startsAt = parseTime(task.notBefore);
  const startsIn = startsAt === null ? null : inText(startsAt, now);
  if (queued && startsIn !== null) return reason('starts', 'muted', 'clock', `Starts ${startsIn}`);
  return offlineReason(card, context);
}

export function reasonOf(card: BoardCard, context: ReasonContext): CardReason | null {
  const { status, closed } = card.task;
  if (closed) return null;
  if (status === 'needs-me') return needsMeReason(card);
  if (status === 'running') {
    return offlineReason(card, context) ?? livenessReason(card, context.now);
  }
  if (status === 'waiting') return waitingReason(card, context.now);
  if (status === 'todo' || status === 'backlog') return queuedReason(card, context);
  return null;
}
