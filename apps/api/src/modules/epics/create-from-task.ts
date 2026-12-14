import { and, eq, sql } from 'drizzle-orm';

import { epic, task } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { getTask } from '../tasks/queries.js';

export interface EpicFromTask {
  id: string;
  taskId: string;
  name: string;
  icon: string | null;
}

export const createEpicFromTask = async (
  tx: ScopedDatabase,
  draft: EpicFromTask,
): Promise<string> => {
  const root = await getTask(tx, draft.taskId);
  const created = await tx
    .insert(epic)
    .values({ id: draft.id, projectId: root.projectId, name: draft.name, icon: draft.icon })
    .onConflictDoNothing()
    .returning({ id: epic.id });
  if (created.length === 0) throw new ApiError('conflict', 'that epic id is taken');
  await tx
    .update(task)
    .set({ epicId: draft.id })
    .where(
      and(
        eq(task.projectId, root.projectId),
        sql`${task.id} in (
          with recursive tree(id) as (
            select t.id from task t where t.id = ${root.id}
            union
            select c.id from task c join tree on c.parent_id = tree.id
          )
          select id from tree
        )`,
      ),
    );
  return root.projectId;
};
