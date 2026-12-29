import { advertisedCliClientMachinesRoute, listClientDirectoriesRoute } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import { loadFailed } from '../../components/index.js';
import {
  machinePresenceKey,
  usageHolds,
  usageOpen,
  type UiMachine,
} from '../../components/machines/index.js';
import { usePage, type Page } from '../../pages/index.js';
import { useSchedules, type ScheduleView, type SchedulesData } from '../automation/index.js';
import { attempt } from '../../tasks/card-model.js';
import { referencePoll } from '../../tasks/task-list.js';
import { usageLines, usageWindows, type UsageWindow } from './machine-model.js';
import { PROJECT_DIRECTORIES, UNREADABLE_DIRECTORY } from '../../projects/declared-directories.js';

export interface MachineDirectory {
  readonly id: string;
  readonly path: string;
  readonly repo: string | null;
  readonly projectId: string;
  readonly lastUsedAt: string | null;
}

const offersLastUsed = (page: Page | null): boolean =>
  page?.features.includes(PROJECT_DIRECTORIES) === true;

const directoriesQuery = (page: Page | null, machine: string) => ({
  queryKey: [...(page?.base ?? []), 'machine-directories', machine],
  enabled: page !== null && page.features.includes('directories'),
  refetchInterval: referencePoll,
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<readonly MachineDirectory[]> => {
    if (page === null) return [];
    const answer = await page.call(
      listClientDirectoriesRoute,
      { machine, ...(offersLastUsed(page) ? { withLastUsed: 'true' as const } : {}) },
      { signal },
    );
    const opened = await Promise.all(
      answer.directories.map(async (directory): Promise<MachineDirectory> => ({
        id: directory.id,
        path:
          (await attempt(page.keys, bindings.directoryPath(directory.id), directory.path)) ??
          UNREADABLE_DIRECTORY,
        repo: await attempt(page.keys, bindings.directoryRepo(directory.id), directory.repo),
        projectId: directory.projectId,
        lastUsedAt: directory.lastUsedAt ?? null,
      })),
    );
    return opened.sort((a, b) => a.path.localeCompare(b.path));
  },
});

export interface MachineDirectories {
  readonly offered: boolean;
  readonly showLastUsed: boolean;
  readonly directories: readonly MachineDirectory[] | undefined;
  readonly failed: boolean;
  retry(): Promise<unknown>;
}

export function useMachineDirectories(machine: string): MachineDirectories {
  const page = usePage();
  const listing = useQuery(directoriesQuery(page, machine));
  return {
    offered: page?.features.includes('directories') === true,
    showLastUsed: offersLastUsed(page),
    directories: listing.data,
    failed: loadFailed(listing),
    retry: () => listing.refetch(),
  };
}

export function useVersionToInstall(wanted: boolean): string | null {
  const page = usePage();
  const advertised = useQuery({
    queryKey: [...(page?.base ?? []), 'machine-advertised-cli'],
    enabled: page !== null && wanted,
    queryFn: async (): Promise<string | null> =>
      page === null ? null : (await page.call(advertisedCliClientMachinesRoute, {})).version,
  });
  return advertised.data ?? null;
}

export function useReloadPresence(): () => Promise<unknown> {
  const page = usePage();
  const queryClient = useQueryClient();
  return () =>
    page === null
      ? Promise.resolve()
      : queryClient.invalidateQueries({
          queryKey: machinePresenceKey(page.serverId, page.keys.keyId),
        });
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

export interface MachineUsage {
  readonly windows: readonly UsageWindow[];
  readonly lines: readonly string[];
  readonly heldUntil: ReadonlyMap<string, number>;
  readonly openTasks: ReadonlySet<string>;
}

export function useMachineUsages(
  machines: readonly UiMachine[],
): ReadonlyMap<string, MachineUsage> {
  const page = usePage();
  const published = machines.filter((machine) => machine.usage !== null);
  const base = page?.base ?? [];
  const usages = useQuery({
    queryKey: [
      ...base,
      'machine-usage',
      ...published.map((machine) => [machine.name, machine.usage]),
    ],
    enabled: page !== null && published.length > 0,
    placeholderData: (previous, query) =>
      base.every((part, at) => query?.queryKey[at] === part) ? previous : undefined,
    queryFn: async (): Promise<ReadonlyMap<string, MachineUsage>> => {
      if (page === null) return new Map();
      const opened = await Promise.all(
        published.map(async (machine) => {
          const text = await attempt(
            page.keys,
            bindings.machineDocument('machine.usage', machine.name),
            machine.usage,
          );
          return [
            machine.name,
            {
              windows: usageWindows(text),
              lines: usageLines(text),
              heldUntil: usageHolds(text),
              openTasks: usageOpen(text),
            },
          ] as const;
        }),
      );
      return new Map(opened);
    },
  });
  return new Map(
    published.flatMap(({ name }) => {
      const usage = usages.data?.get(name);
      return usage === undefined ? [] : [[name, usage]];
    }),
  );
}
