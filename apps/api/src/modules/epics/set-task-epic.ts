import { eq } from 'drizzle-orm';

import { task } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { lockTask } from '../tasks/queries.js';
import type { TaskRow } from '../tasks/types.js';
import { getEpic } from './queries.js';

export const setTaskEpic = async (
  tx: ScopedDatabase,
  taskId: string,
  epicId: string | null,
): Promise<TaskRow> => {
  const current = await lockTask(tx, taskId);
  if (epicId !== null) {
    const target = await getEpic(tx, epicId);
    if (target.projectId !== current.projectId)
      throw new ApiError('conflict', 'the epic belongs to another project');
  }
  const [row] = await tx.update(task).set({ epicId }).where(eq(task.id, taskId)).returning();
  return row!;
};
