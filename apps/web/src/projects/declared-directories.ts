import { listClientDirectoriesRoute } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';

import { loadFailed } from '../components/LoadFailed.js';
import { usePage } from '../pages/index.js';
import { attempt } from '../tasks/card-model.js';
import { referencePoll } from '../tasks/task-list.js';

export const PROJECT_DIRECTORIES = 'project-directories';
export const UNREADABLE_DIRECTORY = 'Unreadable directory';
export const DECLARED_DIRECTORIES = 'declared-directories';

export interface DeclaredDirectory {
  readonly id: string;
  readonly machine: string;
  readonly path: string;
  readonly repo: string | null;
  readonly projectId: string;
  readonly lastUsedAt: string | null;
}

export interface MachineDeclaredDirectories {
  readonly machine: string;
  readonly directories: readonly DeclaredDirectory[] | undefined;
  readonly failed: boolean;
}

export interface DeclaredDirectories {
  readonly machines: readonly MachineDeclaredDirectories[];
  readonly settled: boolean;
  readonly failed: boolean;
  readonly directories: readonly DeclaredDirectory[];
  retry(): Promise<unknown>;
}

export const byMachineThenPath = (
  a: { readonly machine: string; readonly path: string },
  b: { readonly machine: string; readonly path: string },
): number => a.machine.localeCompare(b.machine) || a.path.localeCompare(b.path);

export function useDeclaredDirectories(
  machines: readonly string[] | undefined,
): DeclaredDirectories {
  const page = usePage();
  const offered = page?.features.includes('directories') === true;
  const withLastUsed = page?.features.includes(PROJECT_DIRECTORIES) === true;
  const names = machines ?? [];
  const listings = useQueries({
    queries: names.map((machine) => ({
      queryKey: [...(page?.base ?? []), DECLARED_DIRECTORIES, machine, withLastUsed],
      enabled: page !== null && offered && machines !== undefined,
      refetchInterval: referencePoll,
      queryFn: async ({ signal }): Promise<readonly DeclaredDirectory[]> => {
        if (page === null) return [];
        const answer = await page.call(
          listClientDirectoriesRoute,
          { machine, ...(withLastUsed ? { withLastUsed: 'true' as const } : {}) },
          { signal },
        );
        const opened = await Promise.all(
          answer.directories.map(async (directory): Promise<DeclaredDirectory> => ({
            id: directory.id,
            machine,
            path:
              (await attempt(page.keys, bindings.directoryPath(directory.id), directory.path)) ??
              UNREADABLE_DIRECTORY,
            repo: await attempt(page.keys, bindings.directoryRepo(directory.id), directory.repo),
            projectId: directory.projectId,
            lastUsedAt: directory.lastUsedAt ?? null,
          })),
        );
        return opened.sort(byMachineThenPath);
      },
    })),
  });
  const settled = machines !== undefined && listings.every((listing) => !listing.isPending);
  return {
    machines: names.map((machine, index) => {
      const listing = listings[index];
      return {
        machine,
        directories: listing?.data,
        failed: listing !== undefined && loadFailed(listing),
      };
    }),
    settled,
    failed: listings.some(loadFailed),
    directories: listings.flatMap((listing) => listing.data ?? []).sort(byMachineThenPath),
    retry: () => Promise.all(listings.filter(loadFailed).map((listing) => listing.refetch())),
  };
}

export function useProjectDirectoryCounts(): ReadonlyMap<string, number> | undefined {
  return useProjectDirectoryCountsQuery().data;
}

export function useProjectDirectoryCountsQuery(): UseQueryResult<ReadonlyMap<string, number>> {
  const page = usePage();
  return useQuery({
    queryKey: [...(page?.base ?? []), 'project-directory-counts'],
    enabled: page !== null && page.features.includes(PROJECT_DIRECTORIES),
    refetchInterval: referencePoll,
    queryFn: async ({ signal }): Promise<ReadonlyMap<string, number>> => {
      if (page === null) return new Map();
      const answer = await page.call(listClientDirectoriesRoute, {}, { signal });
      const counts = new Map<string, number>();
      for (const directory of answer.directories) {
        counts.set(directory.projectId, (counts.get(directory.projectId) ?? 0) + 1);
      }
      return counts;
    },
  });
}
