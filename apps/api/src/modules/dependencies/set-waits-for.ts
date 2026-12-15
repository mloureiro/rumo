import { MAX_TASK_DEPENDENCIES } from '@rumo/contract';
import { and, count, eq, inArray, sql } from 'drizzle-orm';

import { task, taskDependency } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { lockTask } from '../tasks/queries.js';

const waitsTransitivelyFor = async (
  tx: ScopedDatabase,
  starts: readonly string[],
  target: string,
): Promise<boolean> => {
  const [reached] = await tx
    .select({ n: count() })
    .from(task)
    .where(
      and(
        eq(task.id, target),
        sql`${task.id} in (
          with recursive walk(id) as (
            select d.blocker_id from task_dependency d
            where d.task_id in (${sql.join(
              starts.map((start) => sql`${start}`),
              sql`, `,
            )})
            union
            select d.blocker_id from task_dependency d join walk on d.task_id = walk.id
          )
          select id from walk
        )`,
      ),
    );
  return (reached?.n ?? 0) > 0;
};

export const setWaitsFor = async (
  tx: ScopedDatabase,
  taskId: string,
  blockerIds: readonly string[],
): Promise<void> => {
  await lockTask(tx, taskId);
  const wanted = [...new Set(blockerIds)];
  if (wanted.length > MAX_TASK_DEPENDENCIES)
    throw new ApiError('conflict', `a task waits for at most ${MAX_TASK_DEPENDENCIES} tasks`);
  if (wanted.includes(taskId)) throw new ApiError('conflict', 'a task cannot wait for itself');
  if (wanted.length > 0) {
    const known = await tx.select({ id: task.id }).from(task).where(inArray(task.id, wanted));
    if (known.length !== wanted.length) throw new ApiError('not-found', 'no such task to wait for');
    if (await waitsTransitivelyFor(tx, wanted, taskId))
      throw new ApiError('conflict', 'those tasks would wait for each other in a circle');
  }
  const current = await tx
    .select({ blockerId: taskDependency.blockerId })
    .from(taskDependency)
    .where(eq(taskDependency.taskId, taskId));
  const kept = new Set(current.map((row) => row.blockerId));
  const dropped = [...kept].filter((id) => !wanted.includes(id));
  if (dropped.length > 0)
    await tx
      .delete(taskDependency)
      .where(and(eq(taskDependency.taskId, taskId), inArray(taskDependency.blockerId, dropped)));
  const added = wanted.filter((id) => !kept.has(id));
  if (added.length > 0)
    await tx.insert(taskDependency).values(added.map((blockerId) => ({ taskId, blockerId })));
};
