import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { useListReorder, type Anchors, type ListReorder, type ReorderRow } from './list-reorder.js';

export type ReorderGroup = 'proposals' | 'backlog' | 'todo';

const bandOf = (card: BoardCard, now: number): string => {
  if (card.task.status !== 'todo') return '';
  const due = card.task.notBefore;
  if (due !== null && Date.parse(due) > now) return cardUid(card);
  return card.task.next === 'resume' ? 'resume' : 'fresh';
};

export const reorderRowOf = (card: BoardCard, now: number): ReorderRow => ({
  uid: cardUid(card),
  id: card.task.id,
  serverId: card.serverId,
  priority: card.task.priority,
  title: card.title,
  band: bandOf(card, now),
});

export function useGroupReorder(
  key: ReorderGroup,
  cards: readonly BoardCard[],
  now: number,
  moveAmong: (card: BoardCard, status: 'todo' | 'backlog', anchors: Anchors) => void,
): ListReorder {
  const rows = cards.map((card) => reorderRowOf(card, now));
  return useListReorder(rows, (row, anchors) => {
    const card = cards.find((candidate) => cardUid(candidate) === row.uid);
    if (card === undefined) return;
    moveAmong(card, key === 'todo' ? 'todo' : 'backlog', anchors);
  });
}
