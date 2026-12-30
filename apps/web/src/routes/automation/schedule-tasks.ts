import type { TaskStatus } from '@rumo/contract';
import { useMemo } from 'react';

import { loadFailed } from '../../components/index.js';
import type { PresentMachine } from '../../components/machines/index.js';
import { offlineMachine } from '../../components/machines/pinned-offline.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { useTaskList } from '../../tasks/task-list.js';
import { taskNote } from '../task-note.js';

const ORDER: readonly TaskStatus[] = ['needs-me', 'running', 'waiting', 'todo', 'done', 'backlog'];

const byStatus = (a: BoardCard, b: BoardCard): number =>
  ORDER.indexOf(a.task.status) - ORDER.indexOf(b.task.status) ||
  b.task.createdAt.localeCompare(a.task.createdAt);

export interface ScheduleTasks {
  readonly failed: boolean;
  readonly loaded: boolean;
  of(schedule: string): readonly BoardCard[];
  noteOf(card: BoardCard): string | null;
  retry(): void;
}

export function useScheduleTasks(
  machines: readonly PresentMachine[],
  onlineWithinSeconds: number | null,
  now: number,
): ScheduleTasks {
  const { tasks } = useTaskList();
  const bySchedule = useMemo(() => {
    const grouped = new Map<string, BoardCard[]>();
    for (const card of tasks.data ?? []) {
      const id = card.task.scheduleId;
      if (id === null) continue;
      const listed = grouped.get(id);
      if (listed === undefined) grouped.set(id, [card]);
      else listed.push(card);
    }
    for (const cards of grouped.values()) cards.sort(byStatus);
    return grouped;
  }, [tasks.data]);
  const seen = machines.map((entry) => ({
    name: entry.machine.name,
    lastSeenAt: entry.lastSeenAt,
    stopped: entry.stopped,
  }));
  return {
    failed: loadFailed(tasks),
    loaded: tasks.data !== undefined,
    of: (schedule) => bySchedule.get(schedule) ?? [],
    noteOf: (card) =>
      taskNote(card, {
        now,
        offline: offlineMachine(card.task, seen, onlineWithinSeconds, now),
        usageHoldUntil: null,
      }),
    retry: () => void tasks.refetch(),
  };
}
