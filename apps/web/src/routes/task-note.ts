import type { OfflineMachine } from '../components/machines/pinned-offline.js';
import type { BoardCard } from '../tasks/card-model.js';
import { queuedReason, reasonOf } from './board/card-reason.js';
import { timeOf } from './list/list-time.js';

export interface TaskNoteContext {
  readonly now: number;
  readonly offline: OfflineMachine | null;
  readonly usageHoldUntil: number | null;
}

export const taskNote = (card: BoardCard, context: TaskNoteContext): string | null =>
  queuedNote(card, context) ?? timeOf(card, context.now);

const queuedNote = (card: BoardCard, context: TaskNoteContext): string | null =>
  card.task.status === 'todo' ? (queuedReason(card, context)?.text ?? null) : halted(card, context);

const halted = (card: BoardCard, context: TaskNoteContext): string | null =>
  card.task.status === 'running' && context.offline !== null
    ? (reasonOf(card, context)?.text ?? null)
    : null;
