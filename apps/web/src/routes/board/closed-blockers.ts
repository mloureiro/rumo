import type { BoardCard } from '../../tasks/card-model.js';

export function nameClosedBlockers(
  cards: readonly BoardCard[],
  closed: readonly BoardCard[],
): readonly BoardCard[] {
  const known = new Map(closed.map((card) => [card.task.id, card]));
  return cards.map((card) =>
    card.blockers.some((blocker) => blocker.title === null && known.has(blocker.id))
      ? {
          ...card,
          blockers: card.blockers.map((blocker) => {
            const found = blocker.title === null ? known.get(blocker.id) : undefined;
            return found === undefined
              ? blocker
              : { id: blocker.id, title: found.title, status: 'closed' as const };
          }),
        }
      : card,
  );
}
