import {
  getClientTaskRoute,
  listClientFeedsRoute,
  listClientMachinesRoute,
  requestClientFeedRoute,
  type FeedAction,
} from '@rumo/contract';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import { isOnline } from '../../components/runs-on/runs-on-model.js';
import { usePage } from '../../pages/index.js';
import { MACHINE_PRESENCE_FEATURE, PRESENCE_REFRESH_MS } from '../board/board-data.js';
import { attemptTaskField, UNREADABLE_TITLE } from '../board/card-model.js';
import { useNow } from '../board/clock.js';
import { parseTime } from '../board/format.js';
import { decryptFeeds, type MachineFeeds } from './feed-model.js';

export const FEEDS_POLL_MS = 5_000;

export interface FeedsData {
  readonly machines: readonly MachineFeeds[] | undefined;
  readonly failed: boolean;
  readonly offered: boolean;
  request(machine: string, action: FeedAction, id: string): void;
}

export function useFeeds(): FeedsData | null {
  const page = usePage();
  const queryClient = useQueryClient();
  const offered = page?.features.includes('feeds') === true;
  const key = [...(page?.base ?? []), 'feeds'];
  const list = useQuery({
    queryKey: key,
    enabled: page !== null && offered,
    refetchInterval: FEEDS_POLL_MS,
    queryFn: async (): Promise<MachineFeeds[]> => {
      if (page === null) return [];
      const answer = await page.call(listClientFeedsRoute, {});
      return Promise.all(answer.machines.map((machine) => decryptFeeds(page.keys, machine)));
    },
  });
  const request = useMutation({
    mutationFn: (input: { machine: string; action: FeedAction; id: string }) =>
      (page as NonNullable<typeof page>).call(requestClientFeedRoute, input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  if (page === null) return null;
  return {
    machines: list.data,
    failed: list.isError,
    offered,
    request: (machine, action, id) => request.mutate({ machine, action, id }),
  };
}

export interface MachineInfo {
  readonly name: string;
  readonly online: boolean | null;
  readonly lastSeenAt: number | null;
}

export function useMachines(): readonly MachineInfo[] {
  const page = usePage();
  const now = useNow();
  const presence = page?.features.includes(MACHINE_PRESENCE_FEATURE) === true;
  const list = useQuery({
    queryKey: [...(page?.base ?? []), 'machines', presence],
    enabled: page !== null,
    refetchInterval: presence ? PRESENCE_REFRESH_MS : false,
    queryFn: async () => {
      if (page === null) return { machines: [], within: null };
      const answer = await page.call(
        listClientMachinesRoute,
        presence ? { withPresence: 'true' } : {},
      );
      return {
        machines: answer.machines
          .filter((machine) => machine.revokedAt === null)
          .map((machine) => ({ name: machine.name, lastSeenAt: parseTime(machine.lastSeenAt) })),
        within: presence ? (answer.onlineWithinSeconds ?? null) : null,
      };
    },
  });
  const within = list.data?.within ?? null;
  return (list.data?.machines ?? []).map((machine) => ({
    ...machine,
    online: within === null ? null : isOnline(machine.lastSeenAt, within, now),
  }));
}

export interface TaskTitle {
  readonly id: string;
  readonly title: string | null;
  readonly missing: boolean;
}

export function useTaskTitles(ids: readonly string[]): ReadonlyMap<string, TaskTitle> {
  const page = usePage();
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: [...(page?.base ?? []), 'task-title', id],
      enabled: page !== null,
      retry: false,
      queryFn: async (): Promise<string> => {
        if (page === null) return UNREADABLE_TITLE;
        const { task } = await page.call(getClientTaskRoute, { id });
        return (await attemptTaskField(page.keys, 'title', task, task.title)) ?? UNREADABLE_TITLE;
      },
    })),
  });
  return new Map(
    ids.map((id, index) => {
      const result = results[index];
      return [id, { id, title: result?.data ?? null, missing: result?.isError === true }];
    }),
  );
}
