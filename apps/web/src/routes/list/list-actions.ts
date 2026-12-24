import {
  moveClientTaskRoute,
  setClosedClientTaskRoute,
  startAnywayClientTaskRoute,
  takeBackClientTaskRoute,
} from '@rumo/contract';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { callRoute } from '../../auth/api.js';
import { failureSentence, WHEN_RUNNING, type OwnReasons } from '../../components/index.js';
import { useServers } from '../../servers/index.js';
import { ServerUnavailable, type ServerClient } from '../../transport/client.js';
import { optimistic, writeCards, type BoardSource } from '../board/board-data.js';
import { closedKey } from '../../tasks/closed-cards.js';
import { tasksKey } from '../../tasks/task-list.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { applyMove, type MoveRequest } from '../board/columns.js';
import type { Anchors } from './list-reorder.js';

export const START_LEAD = 'The task could not be started.';
export const MOVE_LEAD = 'The task could not be moved.';
export const DISCARD_LEAD = 'The task could not be discarded.';
const RESTORE_LEAD = 'The task could not be brought back.';
export const REOPEN_LEAD = 'The task could not be reopened.';
export const TAKE_BACK_LEAD = 'The task could not be taken back.';

interface Words {
  readonly lead: string;
  readonly own?: OwnReasons;
}

const START: Words = { lead: START_LEAD };
const MOVE: Words = { lead: MOVE_LEAD, own: WHEN_RUNNING };
const DISCARD: Words = { lead: DISCARD_LEAD, own: WHEN_RUNNING };
const RESTORE: Words = { lead: RESTORE_LEAD, own: WHEN_RUNNING };
const REOPEN: Words = { lead: REOPEN_LEAD, own: WHEN_RUNNING };
const TAKE_BACK: Words = { lead: TAKE_BACK_LEAD };

export interface ListActions {
  move(source: BoardSource, move: MoveRequest & { startInput?: string }): Promise<string | null>;
  startAnyway(source: BoardSource, id: string, startInput?: string): Promise<string | null>;
  close(source: BoardSource, id: string): Promise<string | null>;
  reopen(source: BoardSource, card: BoardCard, anchors: Anchors): Promise<string | null>;
  reopenClosed(source: BoardSource, card: BoardCard): Promise<string | null>;
  takeBack(source: BoardSource, id: string): Promise<string | null>;
}

export function useListActions(): ListActions {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  const apply = useCallback(
    async (
      source: BoardSource,
      call: (client: ServerClient) => Promise<unknown>,
      change: (cards: BoardCard[]) => BoardCard[],
      words: Words,
    ): Promise<string | null> => {
      const client = clientOf(source.serverId);
      if (client === null) return failureSentence(words.lead, new ServerUnavailable());
      const key = tasksKey(source.serverId, source.keys.keyId);
      const previous = await optimistic(queryClient, key, change);
      try {
        await call(client);
        return null;
      } catch (error) {
        if (previous !== undefined) writeCards(queryClient, key, previous);
        return failureSentence(words.lead, error, words.own);
      } finally {
        void queryClient.invalidateQueries({ queryKey: key });
        void queryClient.invalidateQueries({
          queryKey: closedKey(source.serverId, source.keys.keyId),
        });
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
          move.startInput === undefined ? MOVE : START,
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
          START,
        ),
      close: (source, id) =>
        apply(
          source,
          (client) => callRoute(client, setClosedClientTaskRoute, { id, closed: true }),
          (cards) => cards.filter((card) => card.task.id !== id),
          DISCARD,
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
          RESTORE,
        ),
      reopenClosed: async (source, card) => {
        const key = closedKey(source.serverId, source.keys.keyId);
        await queryClient.cancelQueries({ queryKey: key });
        const before = queryClient.getQueriesData<BoardCard[]>({ queryKey: key });
        queryClient.setQueriesData<BoardCard[]>({ queryKey: key }, (cards) =>
          cards?.filter((other) => other.task.id !== card.task.id),
        );
        const sentence = await apply(
          source,
          (client) =>
            callRoute(client, setClosedClientTaskRoute, { id: card.task.id, closed: false }),
          (cards) => [...cards, { ...card, task: { ...card.task, closed: false } }],
          REOPEN,
        );
        if (sentence !== null) {
          for (const [query, cards] of before) queryClient.setQueryData(query, cards);
        }
        return sentence;
      },
      takeBack: (source, id) =>
        apply(
          source,
          (client) => callRoute(client, takeBackClientTaskRoute, { id }),
          (cards) => applyMove(cards, { id, status: 'needs-me' }),
          TAKE_BACK,
        ),
    }),
    [apply, queryClient],
  );
}
