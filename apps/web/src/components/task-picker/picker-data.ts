import { useMemo } from 'react';

import { useTaskList } from '../../routes/board/board-data.js';
import type { PickerTask } from './picker-model.js';

export interface PickerTasks {
  readonly tasks: readonly PickerTask[] | undefined;
  readonly failed: boolean;
}

export function usePickerTasks(): PickerTasks {
  const { tasks } = useTaskList();
  const cards = tasks.data;
  const failed = tasks.isError && cards === undefined;
  return useMemo(
    () => ({
      tasks: cards?.map((card) => ({
        id: card.task.id,
        title: card.title,
        icon: card.icon,
        status: card.task.status,
        projectId: card.task.projectId,
        epicId: card.task.epicId ?? null,
      })),
      failed,
    }),
    [cards, failed],
  );
}
