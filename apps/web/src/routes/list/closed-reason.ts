import type { BoardCard } from '../../tasks/card-model.js';

const CLOSED_BY_CLEANUP = /^Closed after \d+ days in Done\.$/;

export function closedReasonOf(card: BoardCard): string | null {
  const text = card.task.closed ? card.task.lastNote?.serverText : undefined;
  return text !== undefined && CLOSED_BY_CLEANUP.test(text) ? text : null;
}
