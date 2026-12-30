import type { Priority, PrState } from '@rumo/contract';

import { PRIORITY_LOOKS, STATUS_LOOKS } from '../../components/badge-maps.js';
import { agoText, inText, parseTime } from '../../time/format.js';
import type { Blocker, BoardCard } from '../../tasks/card-model.js';

export type TagKind =
  | 'label'
  | 'question'
  | 'proposals'
  | 'started-by-agent'
  | 'auto-done'
  | 'proposed'
  | 'watches'
  | 'usage-hold'
  | 'slot'
  | 'waits'
  | 'repeat'
  | 'pause'
  | 'lane'
  | 'borrowed';

export interface TagSpec {
  readonly kind: TagKind;
  readonly label: string;
  readonly title?: string;
  readonly more?: number;
}

export interface TagContext {
  readonly now: number;
  readonly usageHoldUntil: number | null;
}

export const priorityShown = (card: BoardCard): Priority | null =>
  PRIORITY_LOOKS[card.task.priority] === undefined ? null : card.task.priority;

const nameOf = (blocker: Blocker): string => blocker.title ?? 'a closed task';

const describeBlocker = (blocker: Blocker): string =>
  blocker.status === null
    ? nameOf(blocker)
    : `${nameOf(blocker)} (${STATUS_LOOKS[blocker.status].label})`;

export function waitsTagOf(card: {
  readonly task: Pick<BoardCard['task'], 'status'>;
  readonly blockers: BoardCard['blockers'];
}): TagSpec | null {
  const { status } = card.task;
  const [first, ...rest] = card.blockers;
  if (first === undefined || (status !== 'todo' && status !== 'backlog')) return null;
  return {
    kind: 'waits',
    label: `Waits for ${nameOf(first)}`,
    title: `Waits for ${card.blockers.map(describeBlocker).join(', ')}`,
    ...(rest.length === 0 ? {} : { more: rest.length }),
  };
}

export function tagsOf(card: BoardCard, context: TagContext): TagSpec[] {
  const { task } = card;
  const { now } = context;
  const tags: TagSpec[] = card.labels.map((label) => ({ kind: 'label', label }));
  if (task.openQuestion) tags.push({ kind: 'question', label: 'Question' });
  if (card.proposals > 0) tags.push({ kind: 'proposals', label: `${card.proposals} proposed` });
  if (task.createdBy === 'agent' && !task.proposed) {
    tags.push({
      kind: 'started-by-agent',
      label: 'Started by agent',
      title: "Created by its parent's agent and started without your Start",
    });
  }
  if (task.autoDone) {
    tags.push({
      kind: 'auto-done',
      label: 'Auto-done',
      title: 'Its agent may move it to Done when it judges every acceptance criterion met',
    });
  }
  if (task.proposed) tags.push({ kind: 'proposed', label: 'Proposed' });
  if (card.watches > 0) {
    tags.push({
      kind: 'watches',
      label: card.watches === 1 ? '1 watch' : `${card.watches} watches`,
    });
  }

  const holdEnds = context.usageHoldUntil === null ? null : inText(context.usageHoldUntil, now);
  if (task.status === 'todo' && holdEnds !== null) {
    tags.push({ kind: 'usage-hold', label: `Usage hold, ends ${holdEnds}` });
  }
  if (task.status === 'todo' && task.held === true) {
    tags.push({
      kind: 'slot',
      label: 'Waits for a slot',
      title: 'Its schedule runs at its limit of cards at once',
    });
  }
  const waits = waitsTagOf(card);
  if (waits !== null) tags.push(waits);
  if (task.scheduleId !== null) tags.push({ kind: 'repeat', label: 'Repeat' });
  if (task.status === 'todo' && task.paused) tags.push({ kind: 'pause', label: 'Paused' });
  if ((task.status === 'todo' || task.status === 'backlog') && task.requestedLane !== null) {
    tags.push({ kind: 'lane', label: task.requestedLane });
  }
  if (task.status === 'running' && task.borrowed) {
    tags.push({ kind: 'borrowed', label: 'Borrowed', title: "Running in another lane's slot" });
  }
  return tags;
}

export const QUIET_AFTER_MS = 20 * 60_000;

export function pulses(card: BoardCard, now: number): boolean {
  const { task } = card;
  if (task.status !== 'running' || task.stopRequested === true) return false;
  const activeAt = parseTime(task.lastActiveAt);
  return activeAt === null || now - activeAt < QUIET_AFTER_MS;
}

export function ageOf(card: BoardCard, now: number): string | null {
  const at = parseTime(
    card.task.lastNote?.createdAt ?? card.task.lastActiveAt ?? card.task.createdAt,
  );
  return at === null ? null : agoText(at, now);
}

export const MAX_PR_ICONS = 3;

export interface PrIcons {
  readonly shown: readonly PrState[];
  readonly more: number;
}

export function prStatesOf(card: BoardCard): PrIcons {
  const { task } = card;
  const states = task.prs.flatMap((pr) => (pr.state === null ? [] : [pr.state]));
  if (states.length === 0 && task.promptPrState !== null) states.push(task.promptPrState);
  return { shown: states.slice(0, MAX_PR_ICONS), more: Math.max(0, states.length - MAX_PR_ICONS) };
}

export const isMergedOnly = (card: BoardCard): boolean =>
  card.task.prs.length > 0 && card.task.prs.every((pr) => pr.state === 'merged');
