import { listClientDirectoriesRoute, moveClientDirectoryRoute } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '../../app/query-client.js';
import { machinePresenceKey, type UiMachine } from '../../components/machines/index.js';
import { usePage, type Page } from '../../pages/index.js';
import { useSchedules, type ScheduleView, type SchedulesData } from '../automation/index.js';
import { attempt } from '../../tasks/card-model.js';
import { usageLines } from './machine-model.js';
import { ApiError } from '../../session/index.js';
import { UNREADABLE_DIRECTORY } from '../../projects/declared-directories.js';

export interface MachineDirectory {
  readonly id: string;
  readonly path: string;
  readonly repo: string | null;
  readonly projectId: string;
}

const directoriesQuery = (page: Page | null, machine: string) => ({
  queryKey: [...(page?.base ?? []), 'machine-directories', machine],
  enabled: page !== null && page.features.includes('directories'),
  queryFn: async (): Promise<readonly MachineDirectory[]> => {
    if (page === null) return [];
    const answer = await page.call(listClientDirectoriesRoute, { machine });
    const opened = await Promise.all(
      answer.directories.map(async (directory): Promise<MachineDirectory> => ({
        id: directory.id,
        path:
          (await attempt(page.keys, bindings.directoryPath(directory.id), directory.path)) ??
          UNREADABLE_DIRECTORY,
        repo: await attempt(page.keys, bindings.directoryRepo(directory.id), directory.repo),
        projectId: directory.projectId,
      })),
    );
    return opened.sort((a, b) => a.path.localeCompare(b.path));
  },
});

export interface MachineDirectories {
  readonly offered: boolean;
  readonly directories: readonly MachineDirectory[] | undefined;
  readonly failed: boolean;
  retry(): void;
}

export function useMachineDirectories(machine: string): MachineDirectories {
  const page = usePage();
  const listing = useQuery(directoriesQuery(page, machine));
  return {
    offered: page?.features.includes('directories') === true,
    directories: listing.data,
    failed: listing.isError,
    retry: () => void listing.refetch(),
  };
}

export function useReloadPresence(): () => void {
  const page = usePage();
  const queryClient = useQueryClient();
  return () => {
    if (page === null) return;
    void queryClient.invalidateQueries({
      queryKey: machinePresenceKey(page.serverId, page.keys.keyId),
    });
  };
}

export function useDirectoryCounts(machines: readonly string[]): ReadonlyMap<string, number> {
  const page = usePage();
  const listings = useQueries({
    queries: machines.map((machine) => directoriesQuery(page, machine)),
  });
  const counts = new Map<string, number>();
  machines.forEach((machine, index) => {
    const listing = listings[index];
    if (listing?.data !== undefined) counts.set(machine, listing.data.length);
  });
  return counts;
}

export type MoveOutcome = 'moved' | 'in-use' | 'running' | 'failed';

export interface MoveDirectory {
  (id: string, projectId: string, withUsers?: boolean): Promise<MoveOutcome>;
}

export function useMoveDirectory(): MoveDirectory {
  const page = usePage();
  const move = useMutation({
    mutationFn: (input: { id: string; projectId: string; withUsers: boolean }) =>
      (page as NonNullable<typeof page>).call(moveClientDirectoryRoute, {
        id: input.id,
        projectId: input.projectId,
        ...(input.withUsers ? { withUsers: true } : {}),
      }),
    meta: INLINE_ERROR,
  });
  return (id, projectId, withUsers = false) =>
    move.mutateAsync({ id, projectId, withUsers }).then(
      (): MoveOutcome => 'moved',
      (cause: unknown): MoveOutcome => {
        if (cause instanceof ApiError && cause.code === 'directory-in-use') return 'in-use';
        if (cause instanceof ApiError && cause.code === 'conflict') return 'running';
        return 'failed';
      },
    );
}

export interface PinnedSchedules {
  readonly data: SchedulesData | null;
  readonly pinned: readonly ScheduleView[] | undefined;
}

export function usePinnedSchedules(machine: string): PinnedSchedules {
  const data = useSchedules(null);
  return {
    data,
    pinned: data?.schedules?.filter((view) => view.wire.machine === machine),
  };
}

export function useMachineUsage(machine: UiMachine | undefined): readonly string[] {
  const page = usePage();
  const usage = useQuery({
    queryKey: [...(page?.base ?? []), 'machine-usage', machine?.name, machine?.usage],
    enabled: page !== null && machine !== undefined,
    queryFn: async (): Promise<readonly string[]> => {
      if (page === null || machine === undefined) return [];
      return usageLines(
        await attempt(
          page.keys,
          bindings.machineDocument('machine.usage', machine.name),
          machine.usage,
        ),
      );
    },
  });
  return usage.data ?? [];
}
