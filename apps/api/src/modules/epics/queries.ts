import { and, desc, eq, getTableColumns } from 'drizzle-orm';

import { epic, task } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';

export type EpicRow = typeof epic.$inferSelect;

export const getEpic = async (tx: ScopedDatabase, id: string): Promise<EpicRow> => {
  const [row] = await tx.select().from(epic).where(eq(epic.id, id));
  if (!row) throw new ApiError('not-found', 'no such epic');
  return row;
};

export interface ListedEpic extends EpicRow {
  presentRootId: string | null;
}

export const listEpics = (tx: ScopedDatabase): Promise<ListedEpic[]> =>
  tx
    .select({ ...getTableColumns(epic), presentRootId: task.id })
    .from(epic)
    .leftJoin(
      task,
      and(eq(task.owner, epic.owner), eq(task.id, epic.rootTaskId), eq(task.epicId, epic.id)),
    )
    .orderBy(desc(epic.createdAt), desc(epic.id));
