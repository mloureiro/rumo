import { isOpenProposal, type BoardCard } from '../../tasks/card-model.js';

export interface Placement {
  readonly status: BoardCard['task']['status'];
  readonly priority?: BoardCard['task']['priority'];
  readonly before?: BoardCard | undefined;
  readonly beforeId?: string;
  readonly afterId?: string;
}

export function placedCards(
  cards: readonly BoardCard[],
  card: BoardCard,
  placement: Placement,
): BoardCard[] {
  const current = cards.find((other) => other.task.id === card.task.id) ?? card;
  const proposed =
    current.task.proposed && !isOpenProposal({ ...current.task, status: placement.status });
  const moved: BoardCard = {
    ...current,
    task: {
      ...current.task,
      status: placement.status,
      priority: placement.priority ?? current.task.priority,
      proposed: proposed ? false : current.task.proposed,
    },
  };
  const rest = cards.filter((other) => other.task.id !== card.task.id);
  const indexOf = (id: string | undefined): number =>
    rest.findIndex((other) => other.task.id === id);
  const below = indexOf(placement.before?.task.id ?? placement.beforeId);
  if (below >= 0) return rest.toSpliced(below, 0, moved);
  const above = indexOf(placement.afterId);
  return above >= 0 ? rest.toSpliced(above + 1, 0, moved) : [...rest, moved];
}
