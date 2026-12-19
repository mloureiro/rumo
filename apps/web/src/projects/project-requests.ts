import { listClientDirectoriesRoute, listRequestsClientDirectoriesRoute } from '@rumo/contract';
import type { DirectoryRefusal } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { usePage } from '../pages/index.js';
import { attempt } from '../tasks/card-model.js';

export const PROJECT_DIRECTORIES = 'project-directories';
export const REQUEST_REFRESH_MS = 15_000;
export const UNREADABLE_DIRECTORY = 'Unreadable directory';

export interface ProjectRequest {
  readonly id: string;
  readonly machine: string;
  readonly path: string;
  readonly state: 'pending' | 'refused';
  readonly reason: DirectoryRefusal | null;
}

export const byMachineThenPath = (
  a: { readonly machine: string; readonly path: string },
  b: { readonly machine: string; readonly path: string },
): number => a.machine.localeCompare(b.machine) || a.path.localeCompare(b.path);

export function useProjectRequests(
  projectId: string | null,
): UseQueryResult<readonly ProjectRequest[]> {
  const page = usePage();
  const canAdd = page?.features.includes(PROJECT_DIRECTORIES) === true;
  return useQuery({
    queryKey: [...(page?.base ?? []), 'directory-requests', projectId ?? ''],
    enabled: page !== null && canAdd && projectId !== null,
    queryFn: async (): Promise<readonly ProjectRequest[]> => {
      if (page === null || projectId === null) return [];
      const answer = await page.call(listRequestsClientDirectoriesRoute, { project: projectId });
      const opened = await Promise.all(
        answer.requests.map(async (request): Promise<ProjectRequest> => ({
          id: request.id,
          machine: request.machine,
          path:
            (await attempt(page.keys, bindings.directoryPath(request.id), request.path)) ??
            UNREADABLE_DIRECTORY,
          state: request.state,
          reason: request.reason,
        })),
      );
      return opened.sort(byMachineThenPath);
    },
    refetchInterval: (query) =>
      query.state.data?.some((request) => request.state === 'pending') === true
        ? REQUEST_REFRESH_MS
        : false,
  });
}

export function useProjectDirectoryCounts(): ReadonlyMap<string, number> | undefined {
  return useProjectDirectoryCountsQuery().data;
}

export function useProjectDirectoryCountsQuery(): UseQueryResult<ReadonlyMap<string, number>> {
  const page = usePage();
  return useQuery({
    queryKey: [...(page?.base ?? []), 'project-directory-counts'],
    enabled: page !== null && page.features.includes(PROJECT_DIRECTORIES),
    queryFn: async (): Promise<ReadonlyMap<string, number>> => {
      if (page === null) return new Map();
      const answer = await page.call(listClientDirectoriesRoute, {});
      const counts = new Map<string, number>();
      for (const directory of answer.directories) {
        counts.set(directory.projectId, (counts.get(directory.projectId) ?? 0) + 1);
      }
      return counts;
    },
  });
}
