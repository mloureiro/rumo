import type { OfflineMachine } from '../components/machines/pinned-offline.js';
import type { BoardCard } from '../tasks/card-model.js';
import { queuedReason } from './board/card-reason.js';
import { timeOf } from './list/list-time.js';

export const taskNote = (
  card: BoardCard,
  offline: OfflineMachine | null,
  now: number,
): string | null => queuedNote(card, offline, now) ?? timeOf(card, now);

const queuedNote = (card: BoardCard, offline: OfflineMachine | null, now: number): string | null =>
  card.task.status === 'todo'
    ? (queuedReason(card, { now, usageHoldUntil: null, offline })?.text ?? null)
    : null;
