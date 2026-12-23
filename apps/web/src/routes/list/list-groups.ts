import { isOpenProposal, type BoardCard } from '../../tasks/card-model.js';
import type { ListKey } from './list-filter.js';

export interface ListGroupCards {
  readonly key: ListKey;
  readonly cards: readonly BoardCard[];
}

export const groupOf = (card: BoardCard): ListKey => {
  if (card.task.closed) return 'closed';
  return isOpenProposal(card.task) ? 'proposals' : card.task.status;
};

export function groupsOf(
  cards: readonly BoardCard[],
  closed: readonly BoardCard[],
  shown: readonly ListKey[],
): ListGroupCards[] {
  return shown.map((key) => ({
    key,
    cards: key === 'closed' ? closed : cards.filter((card) => groupOf(card) === key),
  }));
}
