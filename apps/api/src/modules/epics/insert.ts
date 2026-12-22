import { epic } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';

export interface NewEpic {
  id: string;
  projectId: string;
  name: string;
  icon: string | null;
}

export const insertEpic = async (tx: ScopedDatabase, values: NewEpic): Promise<void> => {
  const created = await tx
    .insert(epic)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: epic.id });
  if (created.length === 0) throw new ApiError('conflict', 'that epic id is taken');
};
