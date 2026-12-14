import { desc, eq } from 'drizzle-orm';

import { epic } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';

export type EpicRow = typeof epic.$inferSelect;

export const getEpic = async (tx: ScopedDatabase, id: string): Promise<EpicRow> => {
  const [row] = await tx.select().from(epic).where(eq(epic.id, id));
  if (!row) throw new ApiError('not-found', 'no such epic');
  return row;
};

export const listEpics = (tx: ScopedDatabase): Promise<EpicRow[]> =>
  tx.select().from(epic).orderBy(desc(epic.createdAt), desc(epic.id));
