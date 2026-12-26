import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { boxOf } from '../board/boxes.js';
import type { ListKey } from './list-filter.js';

export interface ListGroupCards {
  readonly key: ListKey;
  readonly cards: readonly BoardCard[];
}

export function groupsOf(
  cards: readonly BoardCard[],
  closed: readonly BoardCard[],
  shown: readonly ListKey[],
): ListGroupCards[] {
  return shown.map((key) => ({
    key,
    cards: key === 'closed' ? closed : cards.filter((card) => boxOf(card) === key),
  }));
}

export function keptInNeedsMe(
  groups: readonly ListGroupCards[],
  kept: BoardCard,
  index: number,
): ListGroupCards[] {
  return groups.map(({ key, cards }) => {
    const others = cards.filter((card) => cardUid(card) !== cardUid(kept));
    return {
      key,
      cards:
        key === 'needs-me' ? [...others.slice(0, index), kept, ...others.slice(index)] : others,
    };
  });
}
