import {
  autoClientUpdateRoute,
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
import { useTaskList } from '../tasks/task-list.js';
import { ServerUnavailable } from '../transport/client.js';
import { canStillCancel } from './update-model.js';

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
  const { tasks } = useTaskList();
  const runs = (id: string): boolean =>
    tasks.data === undefined ||
    tasks.data.some(({ task }) => task.id === id && task.status === 'running' && !task.closed);
  // Such a wait can last hours. Once none of its tasks runs, the server stops within seconds.
  const waits = (job: UiUpdateState['job']): boolean =>
    job !== null && job.when === 'idle' && canStillCancel(job) && job.waitingFor.some(runs);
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
      const { data } = state;
      if (data !== undefined && (data.checking || (data.job !== null && !waits(data.job))))
        return JOB_POLL_MS;
      // By itself a job appears with nobody pressing anything, and the shell tells of it.
      return page || data?.auto === true || (data?.job ?? null) !== null ? PAGE_POLL_MS : false;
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

export const useHeldUpdate = (serverId: string) =>
  useQuery<UiUpdateState>({ queryKey: updateKey(serverId), queryFn: skipToken });

export type UpdateAction = 'check' | 'idle' | 'now' | 'cancel' | 'back' | 'auto-on' | 'auto-off';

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
      if (action === 'auto-on' || action === 'auto-off')
        return callRoute(client, autoClientUpdateRoute, { on: action === 'auto-on' });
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

function took(action: UpdateAction, state: UiUpdateState): boolean {
  switch (action) {
    case 'check':
      return false;
    case 'cancel':
      return state.job === null;
    case 'auto-on':
      return state.auto === true;
    case 'auto-off':
      return state.auto === false;
    default:
      return state.job !== null;
  }
}

export function actionFailure(
  action: UpdateAction | undefined,
  error: unknown,
  state: UiUpdateState | undefined,
): string | null {
  if (action === undefined || error === null) return null;
  if (unsure(error) && state !== undefined && took(action, state)) return null;
  return error instanceof ApiError
    ? error.message
    : 'The server did not answer. Try again in a moment.';
}
