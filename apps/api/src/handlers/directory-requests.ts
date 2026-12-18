import type { HandlerSet } from '../http/handler.js';
import {
  addDirectoryRequest,
  answerDirectoryRequest,
  dismissDirectoryRequest,
  listDirectoryRequests,
  pendingDirectoryRequests,
} from '../modules/directory-requests/index.js';
import { announceChange } from '../modules/events/index.js';

export const directoryRequestHandlers: HandlerSet = ({ services }) => {
  const { database, events } = services;

  return {
    'client.directories.request-add': async ({ input, principal }) => {
      await database.withOwner(principal.owner, (tx) => addDirectoryRequest(tx, input));
      await announceChange(events, principal.owner, input.projectId);
      return {};
    },

    'client.directories.requests': async ({ input, principal }) => ({
      requests: await database.withOwner(principal.owner, (tx) =>
        listDirectoryRequests(tx, input.project),
      ),
    }),

    'client.directories.dismiss-request': async ({ input, principal }) => {
      await database.withOwner(principal.owner, (tx) => dismissDirectoryRequest(tx, input.id));
      await announceChange(events, principal.owner);
      return {};
    },

    'machine.directory-requests': async ({ principal }) => ({
      requests: await database.withOwner(principal.owner, (tx) =>
        pendingDirectoryRequests(tx, principal.machineId),
      ),
    }),

    'machine.answer-directory-request': async ({ input, principal }) => {
      await database.withOwner(principal.owner, (tx) =>
        answerDirectoryRequest(tx, principal.machineId, input),
      );
      await announceChange(events, principal.owner);
      return {};
    },
  };
};
