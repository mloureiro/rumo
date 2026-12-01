import type { BoardCard } from '../routes/board/card-model.js';

export function countByProject(
  cards: readonly BoardCard[] | undefined,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { task } of cards ?? []) {
    counts.set(task.projectId, (counts.get(task.projectId) ?? 0) + 1);
  }
  return counts;
}
