import {
  dismissRequestClientDirectoryRoute,
  listClientDirectoriesRoute,
  listRequestsClientDirectoriesRoute,
  requestAddClientDirectoryRoute,
  type DirectoryRefusal,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { useMutation, useQueries, useQuery } from '@tanstack/react-query';

import { INLINE_ERROR } from '../../app/query-client.js';
import { usePage } from '../../pages/index.js';
import { ApiError } from '../../session/index.js';
import { attempt } from '../../tasks/card-model.js';
import { UNREADABLE_DIRECTORY } from './machine-detail-data.js';

export const PROJECT_DIRECTORIES = 'project-directories';
export const REQUEST_REFRESH_MS = 15_000;

export interface ProjectDirectory {
  readonly id: string;
  readonly machine: string;
  readonly path: string;
  readonly repo: string | null;
  readonly lastUsedAt: string | null;
}

export interface ProjectRequest {
  readonly id: string;
  readonly machine: string;
  readonly path: string;
  readonly state: 'pending' | 'refused';
  readonly reason: DirectoryRefusal | null;
}

export interface ProjectDirectoryData {
  readonly offered: boolean;
  readonly canAdd: boolean;
  readonly directories: readonly ProjectDirectory[] | undefined;
  readonly requests: readonly ProjectRequest[];
  readonly failed: boolean;
}

const byMachineThenPath = (
  a: { readonly machine: string; readonly path: string },
  b: { readonly machine: string; readonly path: string },
): number => a.machine.localeCompare(b.machine) || a.path.localeCompare(b.path);

export function useProjectDirectories(
  projectId: string,
  machines: readonly string[] | undefined,
): ProjectDirectoryData {
  const page = usePage();
  const offered = page?.features.includes('directories') === true;
  const canAdd = page?.features.includes(PROJECT_DIRECTORIES) === true;
  const requestList = useQuery({
    queryKey: [...(page?.base ?? []), 'directory-requests', projectId],
    enabled: page !== null && canAdd,
    queryFn: async (): Promise<readonly ProjectRequest[]> => {
      if (page === null) return [];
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
  const waiting = requestList.data?.some((request) => request.state === 'pending') === true;
  const names = machines ?? [];
  const listings = useQueries({
    queries: names.map((machine) => ({
      queryKey: [...(page?.base ?? []), 'project-directories', projectId, machine, canAdd],
      enabled: page !== null && offered && machines !== undefined,
      refetchInterval: waiting ? REQUEST_REFRESH_MS : false,
      queryFn: async (): Promise<readonly ProjectDirectory[]> => {
        if (page === null) return [];
        const answer = await page.call(listClientDirectoriesRoute, {
          machine,
          project: projectId,
          ...(canAdd ? { withLastUsed: 'true' as const } : {}),
        });
        return Promise.all(
          answer.directories.map(async (directory): Promise<ProjectDirectory> => ({
            id: directory.id,
            machine,
            path:
              (await attempt(page.keys, bindings.directoryPath(directory.id), directory.path)) ??
              UNREADABLE_DIRECTORY,
            repo: await attempt(page.keys, bindings.directoryRepo(directory.id), directory.repo),
            lastUsedAt: directory.lastUsedAt ?? null,
          })),
        );
      },
    })),
  });
  const settled = machines !== undefined && listings.every((listing) => !listing.isPending);
  return {
    offered,
    canAdd,
    directories: settled
      ? listings.flatMap((listing) => listing.data ?? []).sort(byMachineThenPath)
      : undefined,
    requests: requestList.data ?? [],
    failed: listings.some((listing) => listing.isError) || requestList.isError,
  };
}

export type AddOutcome = 'added' | 'not-found' | 'conflict' | 'failed';

export interface DirectoryRequests {
  add(input: { machine: string; projectId: string; path: string }): Promise<AddOutcome>;
  dismiss(id: string): Promise<boolean>;
}

export function useDirectoryRequests(): DirectoryRequests {
  const page = usePage();
  const add = useMutation({
    mutationFn: async (input: { machine: string; projectId: string; path: string }) => {
      if (page === null) throw new Error('The server is not available.');
      const id = crypto.randomUUID();
      await page.call(requestAddClientDirectoryRoute, {
        id,
        machine: input.machine,
        projectId: input.projectId,
        path: await seal(page.keys, bindings.directoryPath(id), input.path),
      });
    },
    meta: INLINE_ERROR,
  });
  const dismiss = useMutation({
    mutationFn: async (id: string) => {
      if (page === null) throw new Error('The server is not available.');
      await page.call(dismissRequestClientDirectoryRoute, { id });
    },
    meta: INLINE_ERROR,
  });
  return {
    add: (input) =>
      add.mutateAsync(input).then(
        (): AddOutcome => 'added',
        (cause: unknown): AddOutcome => {
          if (cause instanceof ApiError && cause.code === 'not-found') return 'not-found';
          if (cause instanceof ApiError && cause.code === 'conflict') return 'conflict';
          return 'failed';
        },
      ),
    dismiss: (id) =>
      dismiss.mutateAsync(id).then(
        () => true,
        () => false,
      ),
  };
}

export function useProjectDirectoryCounts(): ReadonlyMap<string, number> | undefined {
  const page = usePage();
  const listing = useQuery({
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
  return listing.data;
}
