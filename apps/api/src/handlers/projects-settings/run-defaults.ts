import { asc, eq, isNotNull, or } from 'drizzle-orm';

import type { ServerContext } from '../../context.js';
import { appUser, project } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { HandlerTable } from '../../http/handler.js';
import { announceChange } from '../../modules/events/index.js';

export const runDefaultsHandlers = (context: ServerContext): HandlerTable => {
  const { database, events } = context.services;
  return {
    'client.run-defaults.get': ({ principal }) =>
      database.withOwner(principal.owner, async (tx) => {
        const [account] = await tx
          .select({ model: appUser.defaultModel, effort: appUser.defaultEffort })
          .from(appUser)
          .where(eq(appUser.username, principal.owner));
        const projects = await tx
          .select({
            projectId: project.id,
            model: project.defaultModel,
            effort: project.defaultEffort,
          })
          .from(project)
          .where(or(isNotNull(project.defaultModel), isNotNull(project.defaultEffort)))
          .orderBy(asc(project.position), asc(project.createdAt), asc(project.id));
        return { account: account ?? { model: null, effort: null }, projects };
      }),

    'client.run-defaults.set': async ({ input, principal }) => {
      const { projectId, model, effort } = input;
      const change = {
        ...(model !== undefined && { defaultModel: model }),
        ...(effort !== undefined && { defaultEffort: effort }),
      };
      await database.withOwner(principal.owner, async (tx) => {
        if (projectId === undefined) {
          await tx.update(appUser).set(change).where(eq(appUser.username, principal.owner));
          return;
        }
        const updated = await tx
          .update(project)
          .set({ ...change, updatedAt: new Date() })
          .where(eq(project.id, projectId))
          .returning({ id: project.id });
        if (updated.length === 0) throw new ApiError('not-found', 'no such project');
      });
      if (projectId !== undefined) await announceChange(events, principal.owner, projectId);
      return {};
    },
  };
};
