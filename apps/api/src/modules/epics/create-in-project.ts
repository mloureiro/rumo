import { and, eq } from 'drizzle-orm';

import { epic } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { resolveProject } from '../tasks/create.js';
import { insertEpic, type NewEpic } from './insert.js';

export const createEpicInProject = async (
  tx: ScopedDatabase,
  draft: NewEpic,
): Promise<string | null> => {
  const projectId = await resolveProject(tx, draft.projectId);
  if (await insertEpic(tx, { ...draft, projectId })) return projectId;
  const [repeated] = await tx
    .select({ id: epic.id })
    .from(epic)
    .where(and(eq(epic.id, draft.id), eq(epic.projectId, projectId)));
  if (!repeated) throw new ApiError('conflict', 'that epic id is taken');
  return null;
};
