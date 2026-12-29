import { listClientTasksRoute } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { loadFailed } from '../components/index.js';
import { useEpicFilter } from '../epics/epic-filter.js';
import { usePage } from '../pages/index.js';
import { useProjectFilter } from '../projects/project-filter.js';
import { parseTime } from '../time/format.js';
import { decryptCard, type BoardCard } from './card-model.js';
import { EPICS_FEATURE, boardKey, leanList, withEpic } from './task-list.js';

export const CLOSED_POLL_MS = 15_000;

export const closedKey = (serverId: string, keyId: string) =>
  [...boardKey(serverId, keyId), 'page', 'closed'] as const;

export const newestFirst = (left: BoardCard, right: BoardCard): number =>
  (parseTime(right.task.updatedAt) ?? 0) - (parseTime(left.task.updatedAt) ?? 0);

export interface ClosedCards {
  readonly cards: readonly BoardCard[] | undefined;
  readonly failed: boolean;
  retry(): Promise<unknown>;
}

export function useClosedCards(enabled: boolean): ClosedCards {
  const page = usePage();
  const { projectId } = useProjectFilter();
  const { epicId } = useEpicFilter();
  const closed = useQuery({
    queryKey: [...closedKey(page?.serverId ?? '', page?.keys.keyId ?? ''), projectId ?? 'all'],
    enabled: enabled && page !== null,
    refetchInterval: CLOSED_POLL_MS,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }): Promise<BoardCard[]> => {
      if (page === null) return [];
      const answer = await page.call(
        listClientTasksRoute,
        {
          ...leanList(page.features),
          ...withEpic(page.features),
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
