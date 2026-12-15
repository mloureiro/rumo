import type { TaskStatus } from '@rumo/contract';

interface Counted {
  readonly task: {
    readonly status: TaskStatus;
    readonly epicId?: string | null | undefined;
    readonly waitsFor?: readonly string[] | undefined;
  };
}

export function countBlocked(cards: readonly Counted[] | undefined, epicId: string): number {
  return (cards ?? []).filter(
    ({ task }) =>
      task.epicId === epicId &&
      (task.status === 'backlog' || task.status === 'todo') &&
      (task.waitsFor?.length ?? 0) > 0,
  ).length;
}

export const STRIP_ORDER: readonly TaskStatus[] = [
  'needs-me',
  'running',
  'waiting',
  'todo',
  'backlog',
  'done',
];

export function countByStatus(
  cards: readonly Counted[] | undefined,
  epicId: string,
): ReadonlyMap<TaskStatus, number> {
  const counts = new Map<TaskStatus, number>();
  for (const { task } of cards ?? []) {
    if (task.epicId === epicId) counts.set(task.status, (counts.get(task.status) ?? 0) + 1);
  }
  return new Map(
    STRIP_ORDER.flatMap((status) => {
      const count = counts.get(status);
      return count === undefined ? [] : [[status, count] as const];
    }),
  );
}

export function needsMeByEpic(cards: readonly Counted[] | undefined): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { task } of cards ?? []) {
    if (task.status === 'needs-me' && task.epicId !== undefined && task.epicId !== null) {
      counts.set(task.epicId, (counts.get(task.epicId) ?? 0) + 1);
    }
  }
  return counts;
}
