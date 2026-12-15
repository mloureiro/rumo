import { and, asc, eq, getTableColumns, inArray, ne } from 'drizzle-orm';

import { task, taskDependency } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';
import type { TaskRow } from '../tasks/types.js';

export const unmetOf = async (
  tx: ScopedDatabase,
  taskIds: readonly string[],
): Promise<Map<string, string[]>> => {
  const unmet = new Map<string, string[]>();
  if (taskIds.length === 0) return unmet;
  const found = await tx
    .select({ taskId: taskDependency.taskId, blockerId: taskDependency.blockerId })
    .from(taskDependency)
    .innerJoin(
      task,
      and(eq(task.owner, taskDependency.owner), eq(task.id, taskDependency.blockerId)),
    )
    .where(and(inArray(taskDependency.taskId, [...taskIds]), ne(task.status, 'done')))
    .orderBy(asc(taskDependency.createdAt), asc(taskDependency.blockerId));
  for (const { taskId, blockerId } of found)
    unmet.set(taskId, [...(unmet.get(taskId) ?? []), blockerId]);
  return unmet;
};

export const dependenciesOf = (tx: ScopedDatabase, taskId: string): Promise<TaskRow[]> =>
  tx
    .select(getTableColumns(task))
    .from(taskDependency)
    .innerJoin(
      task,
      and(eq(task.owner, taskDependency.owner), eq(task.id, taskDependency.blockerId)),
    )
    .where(eq(taskDependency.taskId, taskId))
    .orderBy(asc(taskDependency.createdAt), asc(taskDependency.blockerId));
