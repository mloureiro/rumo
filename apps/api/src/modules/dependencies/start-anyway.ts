import { and, eq, inArray } from 'drizzle-orm';

import { taskDependency } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { moveTask } from '../tasks/move.js';
import { lockTask } from '../tasks/queries.js';
import type { TaskOptions, TaskRow } from '../tasks/types.js';
import { unmetOf } from './queries.js';

export const startAnyway = async (
  tx: ScopedDatabase,
  input: { id: string; startInput?: string | undefined },
  by: string,
  options: TaskOptions = {},
): Promise<TaskRow> => {
  const current = await lockTask(tx, input.id);
  if (current.status !== 'backlog' && current.status !== 'todo')
    throw new ApiError(
      'conflict',
      `the task is ${current.status}: only a waiting task starts anyway`,
    );
  const started =
    current.status === 'backlog'
      ? await moveTask(
          tx,
          { id: input.id, status: 'todo', startInput: input.startInput },
          by,
          options,
        )
      : current;
  const unmet = (await unmetOf(tx, [input.id])).get(input.id) ?? [];
  if (unmet.length > 0)
    await tx
      .delete(taskDependency)
      .where(and(eq(taskDependency.taskId, input.id), inArray(taskDependency.blockerId, unmet)));
  return started;
};
