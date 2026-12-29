import { listClientTasksRoute } from '@rumo/contract';
import type { Keys } from '@rumo/sealing';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, type MutableRefObject } from 'react';

import { callRoute } from '../auth/api.js';
import { useKeys } from '../keys/index.js';
import { featuresOf, useServers } from '../servers/index.js';
import type { ServerClient } from '../transport/client.js';
import { countProposals, decryptCard, resolveBlockers, type BoardCard } from './card-model.js';
import { CONTEXT_FEATURE } from './context-model.js';
import { joinLiveReload } from './live-reload.js';
import { useStreamState, type StreamState } from './use-event-stream.js';

export const POLL_MS = 5_000;
export const SAFETY_POLL_MS = 15_000;
export const REFERENCE_POLL_MS = 60_000;
export const LEAN_LIST_FEATURE = 'lean-task-list';

export const retryFirstLoad =
  (otherwise: number | false) =>
  (query: { readonly state: { readonly data: unknown; readonly errorUpdateCount: number } }) =>
    query.state.data === undefined && query.state.errorUpdateCount > 0 ? POLL_MS : otherwise;

interface Polled {
  readonly state: {
    readonly data: unknown;
    readonly error: Error | null;
    readonly errorUpdateCount: number;
  };
}

const pollUnlessFailed = (healthy: number) => (query: Polled) =>
  retryFirstLoad(query.state.error === null ? healthy : POLL_MS)(query);

export const livePoll = (stream: StreamState) =>
  pollUnlessFailed(stream === 'open' ? SAFETY_POLL_MS : POLL_MS);

export const referencePoll = pollUnlessFailed(REFERENCE_POLL_MS);

export const leanList = (features: readonly string[]): { withoutInput?: 'true' } =>
  features.includes(LEAN_LIST_FEATURE) ? { withoutInput: 'true' } : {};

export const PROPOSAL_SEEN_FEATURE = 'proposal-seen';

export const EPICS_FEATURE = 'epics';
export const EPICS_WITHOUT_TASK_FEATURE = 'epics-without-task';

export const withEpic = (features: readonly string[]): { withEpic?: 'true' } =>
  features.includes(EPICS_FEATURE) ? { withEpic: 'true' } : {};

export const DEPENDENCIES_FEATURE = 'dependencies';

export const withWaitsFor = (features: readonly string[]): { withWaitsFor?: 'true' } =>
  features.includes(DEPENDENCIES_FEATURE) ? { withWaitsFor: 'true' } : {};

export const SERVER_NOTE_FEATURE = 'server-note-text';

export const FOLLOW_UP_FEATURE = 'follow-up-start';

export const withFollowUpStart = (features: readonly string[]): { withFollowUpStart?: 'true' } =>
  features.includes(FOLLOW_UP_FEATURE) ? { withFollowUpStart: 'true' } : {};

export const RUN_DIRECTORY_FEATURE = 'run-directory';
export const SCHEDULE_PROJECT_FEATURE = 'schedule-project';

export const listRequest = (
  features: readonly string[],
): {
  withoutInput?: 'true';
  withProposalSeen?: 'true';
  withEpic?: 'true';
  withWaitsFor?: 'true';
  withServerNote?: 'true';
} => ({
  ...leanList(features),
  ...(features.includes(PROPOSAL_SEEN_FEATURE) ? { withProposalSeen: 'true' as const } : {}),
  ...withEpic(features),
  ...withWaitsFor(features),
  ...(features.includes(SERVER_NOTE_FEATURE) ? { withServerNote: 'true' as const } : {}),
});

export const boardKey = (serverId: string, keyId: string) => ['board', serverId, keyId] as const;
export const tasksKey = (serverId: string, keyId: string) =>
  [...boardKey(serverId, keyId), 'tasks'] as const;

export const taskKey = (serverId: string, keyId: string, id: string) =>
  [...boardKey(serverId, keyId), 'task', id] as const;

export interface TaskList {
  readonly scope: string;
  readonly keys: Keys | null;
  readonly keyId: string;
  readonly features: readonly string[];
  readonly enabled: boolean;
  readonly stream: StreamState;
  readonly clientRef: MutableRefObject<ServerClient | null>;
  readonly tasks: UseQueryResult<BoardCard[]>;
}

export function useTaskListOwnedIf(owner: boolean): TaskList {
  const { active, clientOf, connectionOf } = useServers();
  const { state } = useKeys();
  const queryClient = useQueryClient();
  const serverId = active?.id ?? null;
  const keys = state.status === 'unlocked' ? state.keys : null;
  const clientRef = useRef<ServerClient | null>(null);
  clientRef.current = serverId === null ? null : clientOf(serverId);
  const hasClient = clientRef.current !== null;
  const keyId = keys?.keyId ?? '';
  const scope = serverId ?? '';
  const features = serverId === null ? [] : featuresOf(connectionOf(serverId));

  const stream = useStreamState(scope, keys === null || !hasClient ? null : clientRef.current);
  const enabled = keys !== null && hasClient;

  useEffect(() => {
    const client = clientRef.current;
    if (!owner || !enabled || client === null) return undefined;
    return joinLiveReload(queryClient, scope, keyId, client);
  }, [owner, enabled, queryClient, scope, keyId]);

  const tasks = useQuery({
    queryKey: tasksKey(scope, keyId),
    enabled,
    refetchInterval: owner ? livePoll(stream) : retryFirstLoad(false),
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }): Promise<BoardCard[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const answer = await callRoute(client, listClientTasksRoute, listRequest(features), {
        signal,
      });
      const withContext = features.includes(CONTEXT_FEATURE);
      const cards = await Promise.all(
        answer.tasks.map(async (task) => ({
          ...(await decryptCard(keys, task, withContext)),
          serverId: scope,
        })),
      );
      return countProposals(resolveBlockers(cards));
    },
  });
  return { scope, keys, keyId, features, enabled, stream, clientRef, tasks };
}

export const useTaskList = (): TaskList => useTaskListOwnedIf(false);

export const useTaskListOwner = (): TaskList => useTaskListOwnedIf(true);
