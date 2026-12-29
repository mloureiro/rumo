import {
  MAX_SEEN_IDS,
  markProposalsSeenClientTaskRoute,
  type UiTaskListItem,
} from '@rumo/contract';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { callRoute } from '../../auth/api.js';
import { featuresOf, useServers } from '../../servers/index.js';
import type { ServerClient } from '../../transport/client.js';
import { writeCards, type BoardSource } from '../board/board-data.js';
import { PROPOSAL_SEEN_FEATURE, tasksKey } from '../../tasks/task-list.js';
import type { BoardCard } from '../../tasks/card-model.js';

export const isUnseen = (
  task: Pick<UiTaskListItem, 'proposed' | 'proposalSeenAt'>,
  features: readonly string[],
): boolean =>
  features.includes(PROPOSAL_SEEN_FEATURE) &&
  task.proposed &&
  (task.proposalSeenAt ?? null) === null;

export async function markSeen(client: ServerClient, ids: readonly string[]): Promise<void> {
  for (let at = 0; at < ids.length; at += MAX_SEEN_IDS) {
    await callRoute(client, markProposalsSeenClientTaskRoute, {
      ids: ids.slice(at, at + MAX_SEEN_IDS),
    });
  }
}

export function useSeenKnown(): (serverId: string | undefined) => boolean {
  const { connectionOf } = useServers();
  return useCallback(
    (serverId) =>
      serverId !== undefined && featuresOf(connectionOf(serverId)).includes(PROPOSAL_SEEN_FEATURE),
    [connectionOf],
  );
}

export function useMarkSeen(): (source: BoardSource, ids: readonly string[]) => Promise<void> {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  const known = useSeenKnown();
  return useCallback(
    async (source, ids) => {
      const client = clientOf(source.serverId);
      if (client === null || ids.length === 0 || !known(source.serverId)) return;
      const key = tasksKey(source.serverId, source.keys.keyId);
      const at = new Date().toISOString();
      const cards = queryClient.getQueryData<BoardCard[]>(key);
      if (cards !== undefined) {
        writeCards(
          queryClient,
          key,
          cards.map((card) =>
            ids.includes(card.task.id) && card.task.proposed
              ? { ...card, task: { ...card.task, proposalSeenAt: card.task.proposalSeenAt ?? at } }
              : card,
          ),
        );
      }
      try {
        await markSeen(client, ids);
      } finally {
        await queryClient.invalidateQueries({ queryKey: key });
      }
    },
    [clientOf, known, queryClient],
  );
}
