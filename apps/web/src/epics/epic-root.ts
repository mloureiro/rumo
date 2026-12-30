interface Member {
  readonly task: {
    readonly id: string;
    readonly parentId: string | null;
    readonly epicId?: string | null | undefined;
  };
}

export function rootOf<Card extends Member>(
  cards: readonly Card[],
  epic: { readonly id: string; readonly rootTaskId: string | null },
  allLoaded = false,
): Card | null {
  const epicId = epic.id;
  if (epic.rootTaskId !== null)
    return cards.find(({ task }) => task.id === epic.rootTaskId && task.epicId === epicId) ?? null;
  const loaded = new Map(cards.map((card) => [card.task.id, card]));
  const roots: Card[] = [];
  for (const card of loaded.values()) {
    if (card.task.epicId !== epicId) continue;
    const { parentId } = card.task;
    const parent = parentId === null ? null : loaded.get(parentId);
    // A parent that is not loaded may be the real root, so no other card can stand for it.
    if (parent === undefined && !allLoaded) return null;
    if (parent?.task.epicId !== epicId) roots.push(card);
  }
  return roots.length === 1 ? (roots[0] ?? null) : null;
}
