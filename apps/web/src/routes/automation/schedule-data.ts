import {
  listClientSchedulesRoute,
  removeClientScheduleRoute,
  setPausedClientScheduleRoute,
  updateClientScheduleRoute,
} from '@rumo/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '../../app/query-client.js';
import { loadFailed } from '../../components/index.js';
import { usePage } from '../../pages/index.js';
import {
  decryptSchedule,
  updateRequest,
  type ScheduleEdit,
  type ScheduleView,
} from './schedule-model.js';

export const SCHEDULES_POLL_MS = 5_000;

export interface SchedulesData {
  readonly schedules: readonly ScheduleView[] | undefined;
  readonly failed: boolean;
  readonly offered: boolean;
  retry(): Promise<unknown>;
  setPaused(id: string, paused: boolean): Promise<unknown>;
  remove(id: string): Promise<unknown>;
  update(view: ScheduleView, edit: ScheduleEdit): Promise<unknown>;
}

export function useSchedules(project: string | null): SchedulesData | null {
  const page = usePage();
  const queryClient = useQueryClient();
  const offered = page?.features.includes('schedules') === true;
  const key = [...(page?.base ?? []), 'schedules'];

  const list = useQuery({
    queryKey: [...key, project ?? 'all'],
    enabled: page !== null && offered,
    refetchInterval: SCHEDULES_POLL_MS,
    queryFn: async ({ signal }): Promise<ScheduleView[]> => {
      if (page === null) return [];
      const answer = await page.call(
        listClientSchedulesRoute,
        project === null ? {} : { project },
        { signal },
      );
      return Promise.all(answer.schedules.map((wire) => decryptSchedule(page.keys, wire)));
    },
  });

  const settled = (): Promise<void> => queryClient.invalidateQueries({ queryKey: key });
  const setPaused = useMutation({
    mutationFn: (input: { id: string; paused: boolean }) =>
      (page as NonNullable<typeof page>).call(setPausedClientScheduleRoute, input),
    onSettled: settled,
    meta: INLINE_ERROR,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      (page as NonNullable<typeof page>).call(removeClientScheduleRoute, { id }),
    onSettled: settled,
    meta: INLINE_ERROR,
  });
  const update = useMutation({
    mutationFn: async (input: { view: ScheduleView; edit: ScheduleEdit }) => {
      const current = page as NonNullable<typeof page>;
      return current.call(
        updateClientScheduleRoute,
        await updateRequest(current.keys, input.view, input.edit),
      );
    },
    onSettled: settled,
    meta: INLINE_ERROR,
  });

  if (page === null) return null;
  return {
    schedules: list.data,
    failed: loadFailed(list),
    offered,
    retry: () => list.refetch(),
    setPaused: (id, paused) => setPaused.mutateAsync({ id, paused }),
    remove: (id) => remove.mutateAsync(id),
    update: (view, edit) => update.mutateAsync({ view, edit }),
  };
}
