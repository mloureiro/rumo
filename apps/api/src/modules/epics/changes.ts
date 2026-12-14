import { eq, sql } from 'drizzle-orm';

import { epic, task } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';
import { getEpic } from './queries.js';

export interface EpicPatch {
  id: string;
  name?: string | undefined;
  icon?: string | null | undefined;
}

export const updateEpic = async (tx: ScopedDatabase, patch: EpicPatch): Promise<string> => {
  const found = await getEpic(tx, patch.id);
  await tx
    .update(epic)
    .set({
      ...(patch.name !== undefined && { name: patch.name }),
      ...(patch.icon !== undefined && { icon: patch.icon }),
      updatedAt: sql`now()`,
    })
    .where(eq(epic.id, patch.id));
  return found.projectId;
};

export const closeEpic = async (tx: ScopedDatabase, id: string): Promise<string> => {
  const found = await getEpic(tx, id);
  if (found.closedAt === null)
    await tx
      .update(epic)
      .set({ closedAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(epic.id, id));
  return found.projectId;
};

export const reopenEpic = async (tx: ScopedDatabase, id: string): Promise<string> => {
  const found = await getEpic(tx, id);
  if (found.closedAt !== null)
    await tx
      .update(epic)
      .set({ closedAt: null, updatedAt: sql`now()` })
      .where(eq(epic.id, id));
  return found.projectId;
};

export const deleteEpic = async (tx: ScopedDatabase, id: string): Promise<string> => {
  const found = await getEpic(tx, id);
  await tx.update(task).set({ epicId: null }).where(eq(task.epicId, id));
  await tx.delete(epic).where(eq(epic.id, id));
  return found.projectId;
};
