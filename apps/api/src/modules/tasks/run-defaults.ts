import { eq } from 'drizzle-orm';

import { appUser, project } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';
import type { TaskRow } from './types.js';

export interface RunSettings {
  model: string | null;
  effort: TaskRow['effort'];
}

export type AskedRunSettings = {
  [Key in keyof RunSettings]?: RunSettings[Key] | undefined;
};

export const runDefaults = async (tx: ScopedDatabase, projectId: string): Promise<RunSettings> => {
  const [row] = await tx
    .select({
      model: project.defaultModel,
      effort: project.defaultEffort,
      accountModel: appUser.defaultModel,
      accountEffort: appUser.defaultEffort,
    })
    .from(project)
    .innerJoin(appUser, eq(appUser.username, project.owner))
    .where(eq(project.id, projectId));
  return {
    model: row?.model ?? row?.accountModel ?? null,
    effort: row?.effort ?? row?.accountEffort ?? null,
  };
};

export const filledRunSettings = async (
  tx: ScopedDatabase,
  projectId: string,
  asked: AskedRunSettings,
): Promise<RunSettings> => {
  const { model, effort } = asked;
  if (model !== undefined && effort !== undefined) return { model, effort };
  const defaults = await runDefaults(tx, projectId);
  return {
    model: model === undefined ? defaults.model : model,
    effort: effort === undefined ? defaults.effort : effort,
  };
};
