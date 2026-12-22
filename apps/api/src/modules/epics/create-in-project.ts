import type { ScopedDatabase } from '../database/index.js';
import { resolveProject } from '../tasks/create.js';
import { insertEpic, type NewEpic } from './insert.js';

export const createEpicInProject = async (tx: ScopedDatabase, draft: NewEpic): Promise<string> => {
  const projectId = await resolveProject(tx, draft.projectId);
  await insertEpic(tx, { ...draft, projectId });
  return projectId;
};
