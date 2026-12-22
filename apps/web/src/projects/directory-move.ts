import { moveClientDirectoryRoute } from '@rumo/contract';
import { useMutation } from '@tanstack/react-query';

import { INLINE_ERROR } from '../app/query-client.js';
import { usePage } from '../pages/index.js';
import { ApiError } from '../session/index.js';

export const RUNNING_IN_FOLDER = 'A task in this folder is running. Move it when the task ends.';

export const FOLDER_NOT_ADDED = 'The folder could not be added.';

export type MoveOutcome = 'moved' | 'in-use' | 'running' | { readonly failed: unknown };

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
        return { failed: cause };
      },
    );
}
