import {
  doneClientTaskRoute,
  getClientTaskRoute,
  listClientMachinesRoute,
  listClientTasksRoute,
  moveClientTaskRoute,
} from '@rumo/contract';
import { bindings, open, type Keys } from '@rumo/sealing';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';

import { callRoute } from '../../auth/api.js';
import { useKeys } from '../../keys/index.js';
import { useServers } from '../../servers/index.js';
import type { ServerClient } from '../../transport/client.js';
import { joinEventStream } from './event-stream.js';
import {
  decryptCard,
  openPrompt,
  resolveBlockers,
  type BoardCard,
  type OpenedPrompt,
} from './card-model.js';
import { CONTEXT_FEATURE } from './context-model.js';
import { applyMove, type MoveRequest } from './columns.js';
import { useEpicFilter } from '../../epics/epic-filter.js';
import { fetchProjectNames } from '../../projects/fetch-projects.js';
import { useProjectFilter } from '../../projects/project-filter.js';
import { parseTime } from './format.js';

export const POLL_MS = 5_000;
export const MACHINES_POLL_MS = 15_000;
export const PRESENCE_REFRESH_MS = 60_000;
export const LEAN_LIST_FEATURE = 'lean-task-list';

export const leanList = (features: readonly string[]): { withoutInput?: 'true' } =>
  features.includes(LEAN_LIST_FEATURE) ? { withoutInput: 'true' } : {};

export const PROPOSAL_SEEN_FEATURE = 'proposal-seen';

export const EPICS_FEATURE = 'epics';

export const withEpic = (features: readonly string[]): { withEpic?: 'true' } =>
  features.includes(EPICS_FEATURE) ? { withEpic: 'true' } : {};

export const DEPENDENCIES_FEATURE = 'dependencies';

export const withWaitsFor = (features: readonly string[]): { withWaitsFor?: 'true' } =>
  features.includes(DEPENDENCIES_FEATURE) ? { withWaitsFor: 'true' } : {};

export const listRequest = (
  features: readonly string[],
): {
  withoutInput?: 'true';
  withProposalSeen?: 'true';
  withEpic?: 'true';
  withWaitsFor?: 'true';
} => ({
  ...leanList(features),
  ...(features.includes(PROPOSAL_SEEN_FEATURE) ? { withProposalSeen: 'true' as const } : {}),
  ...withEpic(features),
  ...withWaitsFor(features),
});

export const MACHINE_PRESENCE_FEATURE = 'machine-presence';

export interface BoardMachine {
  readonly name: string;
  readonly incompatible: boolean;
  readonly heldUntil: ReadonlyMap<string, number>;
  readonly lastSeenAt: number | null;
}

interface MachineSnapshot {
  readonly machines: readonly BoardMachine[];
  readonly onlineWithinSeconds: number | null;
}

export type StreamState = 'unknown' | 'open' | 'down';

const parseHolds = (text: string | null): ReadonlyMap<string, number> => {
  const holds = new Map<string, number>();
  if (text === null) return holds;
  try {
    const parsed = JSON.parse(text) as { held?: unknown; until?: unknown };
    const until = typeof parsed.until === 'string' ? parseTime(parsed.until) : null;
    if (Array.isArray(parsed.held) && until !== null) {
      for (const id of parsed.held) if (typeof id === 'string') holds.set(id, until);
    }
  } catch {
    return holds;
  }
  return holds;
};

async function openText(keys: Keys, binding: ReturnType<typeof bindings.title>, envelope: string) {
  try {
    return await open(keys, binding, envelope);
  } catch {
    return null;
  }
}

export const featuresOf = (
  view: ReturnType<ReturnType<typeof useServers>['connectionOf']>,
): readonly string[] => ('server' in view ? view.server.server.features : []);

export interface BoardData {
  readonly serverId: string;
  readonly serverName: string;
  readonly keys: Keys;
  readonly cards: readonly BoardCard[] | undefined;
  readonly machines: readonly BoardMachine[];
  readonly onlineWithinSeconds: number | null;
  readonly projectNames: ReadonlyMap<string, string> | null;
  readonly refreshFailed: boolean;
  readonly failure: string | null;
  readonly stream: StreamState;
  readonly projectFilter: BoardProjectFilter | null;
  readonly epicFilter: boolean;
  readonly workerless: boolean;
}

export interface BoardProjectFilter {
  readonly name: string | null;
  readonly hidden: number;
}

export const boardKey = (serverId: string, keyId: string) => ['board', serverId, keyId] as const;
export const tasksKey = (serverId: string, keyId: string) =>
  [...boardKey(serverId, keyId), 'tasks'] as const;

export function useEventStream(
  serverId: string,
  client: ServerClient | null,
  onChanged: () => void,
): StreamState {
  const [state, setState] = useState<StreamState>('unknown');
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const clientRef = useRef(client);
  clientRef.current = client;
  const ready = client !== null;
  useEffect(() => {
    const current = clientRef.current;
    if (!ready || current === null) return undefined;
    return joinEventStream(serverId, current, {
      changed: () => changed.current(),
      state: setState,
    });
  }, [serverId, ready]);
  return state;
}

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

const ignoreChange = (): void => undefined;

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

  const stream = useEventStream(
    scope,
    keys === null || !hasClient ? null : clientRef.current,
    owner
      ? () => void queryClient.invalidateQueries({ queryKey: boardKey(scope, keyId) })
      : ignoreChange,
  );
  const interval = owner && stream !== 'open' ? POLL_MS : false;
  const enabled = keys !== null && hasClient;

  const tasks = useQuery({
    queryKey: tasksKey(scope, keyId),
    enabled,
    refetchInterval: interval,
    queryFn: async (): Promise<BoardCard[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const answer = await callRoute(client, listClientTasksRoute, listRequest(features));
      const withContext = features.includes(CONTEXT_FEATURE);
      const cards = await Promise.all(
        answer.tasks.map(async (task) => ({
          ...(await decryptCard(keys, task, withContext)),
          serverId: scope,
        })),
      );
      return resolveBlockers(cards);
    },
  });
  return { scope, keys, keyId, features, enabled, stream, clientRef, tasks };
}

export const useTaskList = (): TaskList => useTaskListOwnedIf(false);

export const useTaskListOwner = (): TaskList => useTaskListOwnedIf(true);

export const useStreamState = (serverId: string, client: ServerClient | null): StreamState =>
  useEventStream(serverId, client, ignoreChange);

export function useBoardData(): BoardData | null {
  const { active } = useServers();
  const { scope, keys, keyId, features, enabled, stream, clientRef, tasks } = useTaskList();
  const serverId = active?.id ?? null;
  const { projectId: filter } = useProjectFilter();
  const { epicId } = useEpicFilter();
  const withProjects = features.includes('projects');
  const presence = features.includes(MACHINE_PRESENCE_FEATURE);

  const machines = useQuery({
    queryKey: [...boardKey(scope, keyId), 'machines'],
    enabled,
    refetchInterval: stream !== 'open' ? MACHINES_POLL_MS : presence ? PRESENCE_REFRESH_MS : false,
    queryFn: async (): Promise<MachineSnapshot> => {
      const client = clientRef.current;
      if (client === null || keys === null) return { machines: [], onlineWithinSeconds: null };
      const answer = await callRoute(
        client,
        listClientMachinesRoute,
        presence ? { withPresence: 'true' } : {},
      );
      const listed = await Promise.all(
        answer.machines
          .filter((machine) => machine.revokedAt === null)
          .map(async (machine) => ({
            name: machine.name,
            incompatible: machine.clientStatus === 'incompatible',
            lastSeenAt: parseTime(machine.lastSeenAt),
            heldUntil: parseHolds(
              machine.usage === null
                ? null
                : await openText(
                    keys,
                    bindings.machineDocument('machine.usage', machine.name),
                    machine.usage,
                  ),
            ),
          })),
      );
      return {
        machines: listed,
        onlineWithinSeconds: presence ? (answer.onlineWithinSeconds ?? null) : null,
      };
    },
  });

  const projects = useQuery({
    queryKey: [...boardKey(scope, keyId), 'projects'],
    enabled: enabled && withProjects,
    queryFn: async (): Promise<Map<string, string>> => {
      const client = clientRef.current;
      if (client === null || keys === null) return new Map();
      return fetchProjectNames(client, keys);
    },
  });

  const filtering = filter !== null && withProjects;
  const inProject = useMemo(
    () => (filtering ? tasks.data?.filter((card) => card.task.projectId === filter) : tasks.data),
    [tasks.data, filter, filtering],
  );
  const epicFiltering = epicId !== null && features.includes(EPICS_FEATURE);
  const cards = useMemo(
    () => (epicFiltering ? inProject?.filter((card) => card.task.epicId === epicId) : inProject),
    [inProject, epicId, epicFiltering],
  );
  const hidden = filtering ? (tasks.data?.length ?? 0) - (inProject?.length ?? 0) : 0;
  const filterName = filter === null ? null : (projects.data?.get(filter) ?? null);

  return useMemo(
    () =>
      serverId === null || keys === null
        ? null
        : {
            serverId,
            serverName: active?.name ?? '',
            keys,
            cards,
            machines: machines.data?.machines ?? [],
            onlineWithinSeconds: machines.data?.onlineWithinSeconds ?? null,
            projectNames: withProjects && projects.data !== undefined ? projects.data : null,
            refreshFailed: tasks.isError,
            failure: tasks.error instanceof Error ? tasks.error.message : null,
            stream,
            projectFilter: filtering ? { name: filterName, hidden } : null,
            epicFilter: epicFiltering,
            workerless: machines.data !== undefined && machines.data.machines.length === 0,
          },
    [
      serverId,
      active?.name,
      keys,
      cards,
      tasks.isError,
      tasks.error,
      machines.data,
      projects.data,
      withProjects,
      stream,
      filtering,
      epicFiltering,
      filterName,
      hidden,
    ],
  );
}

export interface BoardSource {
  readonly serverId: string;
  readonly keys: Keys;
}

export function usePromptOf(): (
  source: BoardSource,
  card: BoardCard,
) => Promise<OpenedPrompt | null> {
  const { clientOf } = useServers();
  return useCallback(
    async (source, card) => {
      const { input } = card.task;
      if (input !== undefined) return openPrompt(source.keys, { ...card.task, input });
      const client = clientOf(source.serverId);
      if (client === null) return null;
      const detail = await callRoute(client, getClientTaskRoute, { id: card.task.id });
      return openPrompt(source.keys, detail.task);
    },
    [clientOf],
  );
}

export interface BoardActions {
  move(source: BoardSource, move: MoveRequest & { startInput?: string }): Promise<unknown>;
  done(source: BoardSource, id: string): Promise<unknown>;
}

export const optimistic = async (
  queryClient: QueryClient,
  key: readonly unknown[],
  change: (cards: BoardCard[]) => BoardCard[],
): Promise<BoardCard[] | undefined> => {
  await queryClient.cancelQueries({ queryKey: key });
  const previous = queryClient.getQueryData<BoardCard[]>(key);
  if (previous !== undefined) queryClient.setQueryData(key, change(previous));
  return previous;
};

interface Rollback {
  readonly key: readonly unknown[];
  readonly previous: BoardCard[] | undefined;
}

export function useBoardActions(): BoardActions {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  const keyOf = (source: BoardSource) => tasksKey(source.serverId, source.keys.keyId);
  const clientFor = (source: BoardSource): ServerClient => {
    const client = clientOf(source.serverId);
    if (client === null) throw new Error('The server is not available.');
    return client;
  };
  const rollback = (context: Rollback | undefined): void => {
    if (context?.previous !== undefined) queryClient.setQueryData(context.key, context.previous);
  };

  const move = useMutation({
    mutationFn: (input: { source: BoardSource; move: MoveRequest & { startInput?: string } }) =>
      callRoute(clientFor(input.source), moveClientTaskRoute, input.move),
    onMutate: async (input): Promise<Rollback> => {
      const key = keyOf(input.source);
      return {
        key,
        previous: await optimistic(queryClient, key, (cards) => applyMove(cards, input.move)),
      };
    },
    onError: (_error, _input, context) => rollback(context),
  });
  const done = useMutation({
    mutationFn: (input: { source: BoardSource; id: string }) =>
      callRoute(clientFor(input.source), doneClientTaskRoute, { id: input.id }),
    onMutate: async (input): Promise<Rollback> => {
      const key = keyOf(input.source);
      return {
        key,
        previous: await optimistic(queryClient, key, (cards) =>
          applyMove(cards, { id: input.id, status: 'done' }),
        ),
      };
    },
    onError: (_error, _input, context) => rollback(context),
  });
  return {
    move: (source, request) => move.mutateAsync({ source, move: request }).catch(() => undefined),
    done: (source, id) => done.mutateAsync({ source, id }).catch(() => undefined),
  };
}
