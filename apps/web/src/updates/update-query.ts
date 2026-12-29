import {
  backClientUpdateRoute,
  cancelClientUpdateRoute,
  checkClientUpdateRoute,
  getClientUpdateRoute,
  startClientUpdateRoute,
  type UiUpdateState,
} from '@rumo/contract';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '../app/query-client.js';
import { callRoute } from '../auth/api.js';
import { featuresOf, useServers } from '../servers/index.js';
import { ApiError } from '../session/api-error.js';
import { ServerUnavailable } from '../transport/client.js';

export const UPDATE_FEATURE = 'server-update';
export const JOB_POLL_MS = 2_000;
export const PAGE_POLL_MS = 30_000;

const updateKey = (serverId: string) => ['server-update', serverId] as const;

export const notTheOwner = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403;

export type Availability = 'unknown' | 'hosted' | 'forbidden' | 'offered';

export function useUpdate({ page }: { readonly page: boolean }) {
  const { active, clientOf, connectionOf } = useServers();
  const serverId = active?.id ?? null;
  const view = serverId === null ? undefined : connectionOf(serverId);
  const known = view !== undefined && 'server' in view;
  const offered = featuresOf(view).includes(UPDATE_FEATURE);
  const query = useQuery({
    queryKey: updateKey(serverId ?? ''),
    enabled: serverId !== null && offered,
    queryFn: async ({ signal }): Promise<UiUpdateState> => {
      const client = serverId === null ? null : clientOf(serverId);
      if (client === null) throw new ServerUnavailable();
      return callRoute(client, getClientUpdateRoute, {}, { signal });
    },
    refetchInterval: ({ state }) => {
      if (notTheOwner(state.error)) return false;
      if (state.data !== undefined && (state.data.job !== null || state.data.checking))
        return JOB_POLL_MS;
      return page ? PAGE_POLL_MS : false;
    },
  });
  const availability: Availability = !known
    ? 'unknown'
    : !offered
      ? 'hosted'
      : notTheOwner(query.error)
        ? 'forbidden'
        : 'offered';
  return { serverId, availability, query };
}

export const useHeldUpdate = (serverId: string): UiUpdateState | undefined =>
  useQuery<UiUpdateState>({ queryKey: updateKey(serverId), queryFn: skipToken }).data;

export type UpdateAction = 'check' | 'idle' | 'now' | 'cancel' | 'back';

export function useUpdateAction(serverId: string | null) {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  return useMutation({
    meta: INLINE_ERROR,
    mutationFn: async (action: UpdateAction): Promise<UiUpdateState> => {
      const client = serverId === null ? null : clientOf(serverId);
      if (client === null) throw new ServerUnavailable();
      if (action === 'check') return callRoute(client, checkClientUpdateRoute, {});
      if (action === 'cancel') return callRoute(client, cancelClientUpdateRoute, {});
      if (action === 'back') return callRoute(client, backClientUpdateRoute, {});
      return callRoute(client, startClientUpdateRoute, { when: action });
    },
    onSuccess: async (state) => {
      const queryKey = updateKey(serverId ?? '');
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, state);
    },
    // A 503, or no answer at all, does not say that nothing happened.
    onError: () => queryClient.refetchQueries({ queryKey: updateKey(serverId ?? '') }),
  });
}

const unsure = (error: unknown): boolean => !(error instanceof ApiError) || error.status >= 500;

export function actionFailure(
  action: UpdateAction | undefined,
  error: unknown,
  state: UiUpdateState | undefined,
): string | null {
  if (action === undefined || error === null) return null;
  const done =
    state !== undefined &&
    (action === 'cancel' ? state.job === null : action === 'check' ? false : state.job !== null);
  if (unsure(error) && done) return null;
  return error instanceof ApiError
    ? error.message
    : 'The server did not answer. Try again in a moment.';
}
