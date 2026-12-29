import {
  getClientTaskRoute,
  listClientFeedsRoute,
  requestClientFeedRoute,
  type FeedAction,
} from '@rumo/contract';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '../../app/query-client.js';
import {
  failureSentence,
  loadFailed,
  useFailure,
  type OwnReasons,
} from '../../components/index.js';
import { usePage } from '../../pages/index.js';
import { attemptTaskField, UNREADABLE_TITLE } from '../../tasks/card-model.js';
import { decryptFeeds, type MachineFeeds } from './feed-model.js';

export const FEEDS_POLL_MS = 5_000;

export const ACTION_LABEL: Readonly<Record<FeedAction, string>> = {
  run: 'Run now',
  pause: 'Pause',
  resume: 'Resume',
};

const WHEN_MACHINE_GONE: OwnReasons = { missing: 'This machine is no longer on this server.' };

const requestFailed = (action: FeedAction, cause: unknown): string =>
  failureSentence(`${ACTION_LABEL[action]} could not be sent.`, cause, WHEN_MACHINE_GONE);

export interface FailedRequest {
  readonly machine: string;
  readonly id: string;
}

export interface FeedsData {
  readonly machines: readonly MachineFeeds[] | undefined;
  readonly failed: boolean;
  readonly failedRequest: { readonly key: FailedRequest; readonly sentence: string } | null;
  readonly offered: boolean;
  retry(): Promise<unknown>;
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
    queryFn: async ({ signal }): Promise<MachineFeeds[]> => {
      if (page === null) return [];
      const answer = await page.call(listClientFeedsRoute, {}, { signal });
      return Promise.all(answer.machines.map((machine) => decryptFeeds(page.keys, machine)));
    },
  });
  const { failure, report, clear } = useFailure<FailedRequest>();
  const request = useMutation({
    mutationFn: (input: { machine: string; action: FeedAction; id: string }) =>
      (page as NonNullable<typeof page>).call(requestClientFeedRoute, input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
    meta: INLINE_ERROR,
  });

  if (page === null) return null;
  return {
    machines: list.data,
    failed: loadFailed(list),
    failedRequest: failure,
    offered,
    retry: () => list.refetch(),
    request: (machine, action, id) => {
      clear();
      request
        .mutateAsync({ machine, action, id })
        .catch((cause: unknown) => report(requestFailed(action, cause), { machine, id }));
    },
  };
}

export interface TaskTitle {
  readonly id: string;
  readonly title: string | null;
  readonly icon: string | null;
  readonly missing: boolean;
}

export function useTaskTitles(ids: readonly string[]): ReadonlyMap<string, TaskTitle> {
  const page = usePage();
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: [...(page?.base ?? []), 'task-heading', id],
      enabled: page !== null,
      retry: false,
      queryFn: async ({
        signal,
      }): Promise<{ readonly title: string; readonly icon: string | null }> => {
        if (page === null) return { title: UNREADABLE_TITLE, icon: null };
        const { task } = await page.call(getClientTaskRoute, { id }, { signal });
        const [title, icon] = await Promise.all([
          attemptTaskField(page.keys, 'title', task, task.title),
          attemptTaskField(page.keys, 'icon', task, task.icon ?? null),
        ]);
        return { title: title ?? UNREADABLE_TITLE, icon };
      },
    })),
  });
  return new Map(
    ids.map((id, index) => {
      const result = results[index];
      return [
        id,
        {
          id,
          title: result?.data?.title ?? null,
          icon: result?.data?.icon ?? null,
          missing: result?.isError === true,
        },
      ];
    }),
  );
}
