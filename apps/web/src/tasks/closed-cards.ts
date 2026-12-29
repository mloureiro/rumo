import { listClientTasksRoute } from '@rumo/contract';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { loadFailed } from '../components/index.js';
import { useEpicFilter } from '../epics/epic-filter.js';
import { usePage } from '../pages/index.js';
import { useProjectFilter } from '../projects/project-filter.js';
import { useNow } from '../time/clock.js';
import { parseTime } from '../time/format.js';
import { decryptCard, type BoardCard } from './card-model.js';
import { EPICS_FEATURE, SERVER_NOTE_FEATURE, boardKey, leanList, withEpic } from './task-list.js';

export const CLOSED_POLL_MS = 15_000;

export const closedKey = (serverId: string, keyId: string) =>
  [...boardKey(serverId, keyId), 'page', 'closed'] as const;

export const newestFirst = (left: BoardCard, right: BoardCard): number =>
  (parseTime(right.task.updatedAt) ?? 0) - (parseTime(left.task.updatedAt) ?? 0);

export type ClosedRead = 'live' | 'counted' | 'never';

export function closedChanged(queryClient: QueryClient, serverId: string, keyId: string): void {
  const queryKey = closedKey(serverId, keyId);
  queryClient.setQueriesData<BoardCard[]>({ queryKey }, (cards) => cards, { updatedAt: 0 });
  void queryClient.invalidateQueries({ queryKey });
}

export interface ClosedCards {
  readonly cards: readonly BoardCard[] | undefined;
  readonly failed: boolean;
  retry(): Promise<unknown>;
}

function useClosedQuery(projectId: string | null, read: ClosedRead) {
  const page = usePage();
  const queryClient = useQueryClient();
  const now = useNow(CLOSED_POLL_MS);
  const queryKey = [...closedKey(page?.serverId ?? '', page?.keys.keyId ?? ''), projectId ?? 'all'];
  const held = queryClient.getQueryState(queryKey);
  // Every change on the board marks this list as old, and a bar that only counts it must not read it each time.
  const countDue =
    held?.data === undefined || (held.isInvalidated && now - held.dataUpdatedAt >= CLOSED_POLL_MS);
  return useQuery({
    queryKey,
    enabled: page !== null && (read === 'live' || (read === 'counted' && countDue)),
    refetchInterval: read === 'live' ? CLOSED_POLL_MS : false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }): Promise<BoardCard[]> => {
      if (page === null) return [];
      const answer = await page.call(
        listClientTasksRoute,
        {
          ...leanList(page.features),
          ...withEpic(page.features),
          ...(page.features.includes(SERVER_NOTE_FEATURE) ? { withServerNote: 'true' } : {}),
          closed: 'true',
          ...(projectId === null || !page.features.includes('projects')
            ? {}
            : { project: projectId }),
        },
        { signal },
      );
      const cards = await Promise.all(
        answer.tasks
          .filter((task) => task.closed)
          .map(async (task) => ({
            ...(await decryptCard(page.keys, task)),
            serverId: page.serverId,
          })),
      );
      return cards.sort(newestFirst);
    },
  });
}

export function useClosedCount(projectId: string): number | undefined {
  return useClosedQuery(projectId, 'counted').data?.filter(
    (card) => card.task.projectId === projectId,
  ).length;
}

export function useClosedCards(read: ClosedRead): ClosedCards {
  const page = usePage();
  const { projectId } = useProjectFilter();
  const { epicId } = useEpicFilter();
  const closed = useClosedQuery(projectId, read);
  const filtering = epicId !== null && page?.features.includes(EPICS_FEATURE) === true;
  const cards = useMemo(
    () => (filtering ? closed.data?.filter((card) => card.task.epicId === epicId) : closed.data),
    [closed.data, epicId, filtering],
  );
  const failed = loadFailed(closed);
  const { refetch } = closed;
  const retry = useCallback(() => refetch(), [refetch]);
  return useMemo(() => ({ cards, failed, retry }), [cards, failed, retry]);
}
