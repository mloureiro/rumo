import { epic } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';

export interface NewEpic {
  id: string;
  projectId: string;
  name: string;
  icon: string | null;
  rootTaskId?: string;
}

export const insertEpic = async (tx: ScopedDatabase, values: NewEpic): Promise<boolean> => {
  const created = await tx
    .insert(epic)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: epic.id });
  return created.length > 0;
};
