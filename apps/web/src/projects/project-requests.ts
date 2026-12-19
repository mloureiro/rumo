import { listRequestsClientDirectoriesRoute } from '@rumo/contract';
import type { DirectoryRefusal } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { usePage } from '../pages/index.js';
import { attempt } from '../tasks/card-model.js';
import {
  PROJECT_DIRECTORIES,
  UNREADABLE_DIRECTORY,
  byMachineThenPath,
} from './declared-directories.js';

export const REQUEST_REFRESH_MS = 15_000;

export interface ProjectRequest {
  readonly id: string;
  readonly machine: string;
  readonly path: string;
  readonly state: 'pending' | 'refused';
  readonly reason: DirectoryRefusal | null;
}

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
