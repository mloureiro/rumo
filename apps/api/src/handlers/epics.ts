import type { ServerContext } from '../context.js';
import { ApiError } from '../errors.js';
import type { HandlerTable } from '../http/handler.js';
import {
  closeEpic,
  createEpicFromTask,
  createEpicInProject,
  deleteEpic,
  listEpics,
  reopenEpic,
  toWireEpic,
  updateEpic,
} from '../modules/epics/index.js';
import { announceChange, announceTaskChange } from '../modules/events/index.js';
import type { ScopedDatabase } from '../modules/database/index.js';
import { isTrue } from './tasks.js';

export const epicHandlers = (context: ServerContext): HandlerTable => {
  const { database, events } = context.services;
  const change =
    (announce: typeof announceChange) =>
    async (
      owner: string,
      work: (tx: ScopedDatabase) => Promise<string | null>,
    ): Promise<Record<string, never>> => {
      const projectId = await database.withOwner(owner, work);
      if (projectId !== null) await announce(events, owner, projectId);
      return {};
    };
  const epicChange = change(announceChange);
  const membershipChange = change(announceTaskChange);

  return {
    'client.epics.list': ({ input, principal }) =>
      database.withOwner(principal.owner, async (tx) => ({
        epics: (await listEpics(tx)).map((row) =>
          toWireEpic(row, { withRoot: isTrue(input.withRoot) }),
        ),
      })),

    'client.epics.create': ({ input, principal }) => {
      const { taskId, projectId, ...draft } = input;
      if (taskId !== undefined)
        return membershipChange(principal.owner, (tx) =>
          createEpicFromTask(tx, { ...draft, taskId }),
        );
      if (projectId !== undefined)
        return epicChange(principal.owner, (tx) =>
          createEpicInProject(tx, { ...draft, projectId }),
        );
      throw new ApiError('bad-request', 'exactly one of taskId or projectId');
    },

    'client.epics.update': ({ input, principal }) =>
      epicChange(principal.owner, (tx) => updateEpic(tx, input)),

    'client.epics.close': ({ input, principal }) =>
      epicChange(principal.owner, (tx) => closeEpic(tx, input.id)),

    'client.epics.reopen': ({ input, principal }) =>
      epicChange(principal.owner, (tx) => reopenEpic(tx, input.id)),

    'client.epics.delete': ({ input, principal }) =>
      membershipChange(principal.owner, (tx) => deleteEpic(tx, input.id)),
  };
};
