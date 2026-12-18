import {
  moveClientTaskRoute,
  setClosedClientTaskRoute,
  startAnywayClientTaskRoute,
} from '@rumo/contract';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { callRoute } from '../../auth/api.js';
import { useServers } from '../../servers/index.js';
import type { ServerClient } from '../../transport/client.js';
import { optimistic, type BoardSource } from '../board/board-data.js';
import { tasksKey } from '../../tasks/task-list.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { applyMove, type MoveRequest } from '../board/columns.js';
import type { Anchors } from './backlog-reorder.js';

export const SERVER_UNAVAILABLE = 'The server is not available.';

export interface BacklogActions {
  move(source: BoardSource, move: MoveRequest & { startInput?: string }): Promise<string | null>;
  startAnyway(source: BoardSource, id: string, startInput?: string): Promise<string | null>;
  close(source: BoardSource, id: string): Promise<string | null>;
  reopen(source: BoardSource, card: BoardCard, anchors: Anchors): Promise<string | null>;
}

export function useBacklogActions(): BacklogActions {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  const apply = useCallback(
    async (
      source: BoardSource,
      call: (client: ServerClient) => Promise<unknown>,
      change: (cards: BoardCard[]) => BoardCard[],
    ): Promise<string | null> => {
      const client = clientOf(source.serverId);
      if (client === null) return SERVER_UNAVAILABLE;
      const key = tasksKey(source.serverId, source.keys.keyId);
      const previous = await optimistic(queryClient, key, change);
      try {
        await call(client);
        return null;
      } catch (error) {
        if (previous !== undefined) queryClient.setQueryData(key, previous);
        return error instanceof Error ? error.message : 'The request failed.';
      } finally {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    [clientOf, queryClient],
  );
  return useMemo(
    () => ({
      move: (source, move) =>
        apply(
          source,
          (client) => callRoute(client, moveClientTaskRoute, move),
          (cards) => applyMove(cards, move),
        ),
      startAnyway: (source, id, startInput) =>
        apply(
          source,
          (client) =>
            callRoute(client, startAnywayClientTaskRoute, {
              id,
              ...(startInput === undefined ? {} : { startInput }),
            }),
          (cards) =>
            applyMove(cards, { id, status: 'todo' }).map((card) =>
              card.task.id === id
                ? { ...card, task: { ...card.task, waitsFor: [] }, blockers: [] }
                : card,
            ),
        ),
      close: (source, id) =>
        apply(
          source,
          (client) => callRoute(client, setClosedClientTaskRoute, { id, closed: true }),
          (cards) => cards.filter((card) => card.task.id !== id),
        ),
      reopen: (source, card, anchors) =>
        apply(
          source,
          (client) =>
            callRoute(client, setClosedClientTaskRoute, { id: card.task.id, closed: false }),
          (cards) =>
            cards.some((other) => other.task.id === card.task.id)
              ? cards
              : applyMove([...cards, card], {
                  id: card.task.id,
                  status: card.task.status,
                  ...anchors,
                }),
        ),
    }),
    [apply],
  );
}
