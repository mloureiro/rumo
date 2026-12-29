import { getClientTaskRoute } from '@rumo/contract';
import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { usePage } from '../pages/index.js';
import { UNREADABLE_TITLE, attemptTaskField, type BoardCard } from '../tasks/card-model.js';
import { boardKey, useTaskList } from '../tasks/task-list.js';

export function useRunningTasks(): readonly BoardCard[] {
  const { tasks } = useTaskList();
  return useMemo(
    () => (tasks.data ?? []).filter(({ task }) => task.status === 'running' && !task.closed),
    [tasks.data],
  );
}

export type TitleOf = (taskId: string) => string | null;

// The state holds only ids, and a task that is closed by now is not in the board's list.
export function useTaskTitles(ids: readonly string[]): TitleOf {
  const { tasks } = useTaskList();
  const page = usePage();
  const listed = useMemo(
    () =>
      new Map(
        (tasks.data ?? []).map((card) => [
          card.task.id,
          card.title === UNREADABLE_TITLE ? null : card.title,
        ]),
      ),
    [tasks.data],
  );
  const others = tasks.data === undefined ? [] : ids.filter((id) => !listed.has(id));
  const fetched = useQueries({
    queries: others.map((id) => ({
      queryKey: [...boardKey(page?.serverId ?? '', page?.keys.keyId ?? ''), 'update-title', id],
      enabled: page !== null,
      queryFn: async (): Promise<string | null> => {
        if (page === null) return null;
        const { task } = await page.call(getClientTaskRoute, { id });
        return attemptTaskField(page.keys, 'title', task, task.title);
      },
    })),
  });
  const found = new Map(others.map((id, index) => [id, fetched[index]?.data ?? null]));
  return (id) => listed.get(id) ?? found.get(id) ?? null;
}
