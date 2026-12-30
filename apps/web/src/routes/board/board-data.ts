import { doneClientTaskRoute, getClientTaskRoute } from '@rumo/contract';
import type { Keys } from '@rumo/sealing';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { INLINE_ERROR } from '../../app/query-client.js';
import { callRoute } from '../../auth/api.js';
import { loadFailed, useLoadError } from '../../components/index.js';
import { useServers } from '../../servers/index.js';
import { ServerUnavailable, type ServerClient } from '../../transport/client.js';
import { openPrompt, type BoardCard, type OpenedPrompt } from '../../tasks/card-model.js';
import { closedChanged } from '../../tasks/closed-cards.js';
import { EPICS_FEATURE, tasksKey, useTaskList } from '../../tasks/task-list.js';
import {
  usageHolds,
  usageOpen,
  useMachineList,
  type MachineSnapshot,
  type ReportedStop,
} from '../../components/machines/index.js';
import { parseTime } from '../../time/format.js';
import { applyMove } from './columns.js';
import { useEpicFilter } from '../../epics/epic-filter.js';
import type { ProjectEntry } from '../../projects/fetch-projects.js';
import { useProjectFilter } from '../../projects/project-filter.js';
import { useProjectEntries } from '../../projects/use-projects.js';

export interface BoardMachine {
  readonly name: string;
  readonly incompatible: boolean;
  readonly heldUntil: ReadonlyMap<string, number>;
  readonly openTasks: ReadonlySet<string>;
  readonly lastSeenAt: number | null;
  readonly stopped: ReportedStop;
}

const boardMachinesOf = (snapshot: MachineSnapshot) => ({
  machines: snapshot.machines.map(({ machine, usage, stopped }): BoardMachine => ({
    stopped,
    name: machine.name,
    incompatible: machine.clientStatus === 'incompatible',
    lastSeenAt: parseTime(machine.lastSeenAt),
    heldUntil: usageHolds(usage),
    openTasks: usageOpen(usage),
  })),
  onlineWithinSeconds: snapshot.onlineWithinSeconds,
});

const projectLooksOf = (entries: readonly ProjectEntry[]) => ({
  names: new Map(entries.map((entry) => [entry.id, entry.label])),
  icons: new Map(entries.map((entry) => [entry.id, entry.icon])),
});

const NO_MACHINES: readonly BoardMachine[] = [];

export interface BoardData {
  readonly serverId: string;
  readonly serverName: string;
  readonly keys: Keys;
  readonly cards: readonly BoardCard[] | undefined;
  readonly machines: readonly BoardMachine[];
  readonly onlineWithinSeconds: number | null;
  readonly projectNames: ReadonlyMap<string, string> | null;
  readonly projectIcons: ReadonlyMap<string, string | null> | null;
  readonly refreshFailed: boolean;
  readonly neverLoaded: boolean;
  readonly loadError: unknown;
  readonly reload: () => Promise<unknown>;
  readonly readAt: number;
  readonly projectFilter: BoardProjectFilter | null;
  readonly epicFilter: boolean;
}

export interface BoardProjectFilter {
  readonly name: string | null;
  readonly hidden: number;
}

export function useBoardData(): BoardData | null {
  const { active } = useServers();
  const { keys, features, tasks } = useTaskList();
  const serverId = active?.id ?? null;
  const { projectId: filter } = useProjectFilter();
  const { epicId } = useEpicFilter();
  const withProjects = features.includes('projects');

  const machines = useMachineList(boardMachinesOf);
  const projects = useProjectEntries(projectLooksOf);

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
  const filterName = filter === null ? null : (projects.data?.names.get(filter) ?? null);

  const neverLoaded = tasks.data === undefined && loadFailed(tasks);
  const loadError = useLoadError(tasks, `${serverId ?? ''} ${keys?.keyId ?? ''}`);
  const { refetch } = tasks;
  const reload = useCallback(() => refetch(), [refetch]);

  return useMemo(
    () =>
      serverId === null || keys === null
        ? null
        : {
            serverId,
            serverName: active?.name ?? '',
            keys,
            cards,
            machines: machines.data?.machines ?? NO_MACHINES,
            onlineWithinSeconds: machines.data?.onlineWithinSeconds ?? null,
            projectNames: withProjects ? (projects.data?.names ?? null) : null,
            projectIcons: withProjects ? (projects.data?.icons ?? null) : null,
            refreshFailed: tasks.isError && tasks.data !== undefined,
            neverLoaded,
            loadError,
            reload,
            readAt: tasks.dataUpdatedAt,
            projectFilter: filtering ? { name: filterName, hidden } : null,
            epicFilter: epicFiltering,
          },
    [
      serverId,
      active?.name,
      keys,
      cards,
      tasks.isError,
      tasks.data,
      neverLoaded,
      loadError,
      reload,
      tasks.dataUpdatedAt,
      machines.data,
      projects.data,
      withProjects,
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
  done(source: BoardSource, id: string): Promise<MoveFailure | null>;
}

export interface MoveFailure {
  readonly cause: unknown;
}

export const writeCards = (
  queryClient: QueryClient,
  key: readonly unknown[],
  cards: BoardCard[],
): void => {
  // setQueryData would also mark the query successful and clear its error, hiding the refresh warning.
  queryClient.getQueryCache().find<BoardCard[]>({ queryKey: key, exact: true })?.setState({
    data: cards,
  });
};

export const optimistic = async (
  queryClient: QueryClient,
  key: readonly unknown[],
  change: (cards: BoardCard[]) => BoardCard[],
): Promise<BoardCard[] | undefined> => {
  const cancelled = queryClient.cancelQueries({ queryKey: key });
  const previous = queryClient.getQueryData<BoardCard[]>(key);
  if (previous !== undefined) writeCards(queryClient, key, change(previous));
  await cancelled;
  return previous;
};

export type TaskWrite = (
  source: BoardSource,
  call: (client: ServerClient) => Promise<unknown>,
  change: (cards: BoardCard[]) => BoardCard[],
) => Promise<MoveFailure | null>;

export function useTaskWrite(): TaskWrite {
  const { clientOf } = useServers();
  const queryClient = useQueryClient();
  return useCallback(
    async (source, call, change) => {
      const client = clientOf(source.serverId);
      if (client === null) return { cause: new ServerUnavailable() };
      const key = tasksKey(source.serverId, source.keys.keyId);
      const previous = await optimistic(queryClient, key, change);
      try {
        await call(client);
        return null;
      } catch (cause) {
        if (previous !== undefined) writeCards(queryClient, key, previous);
        return { cause };
      } finally {
        void queryClient.invalidateQueries({ queryKey: key });
        closedChanged(queryClient, source.serverId, source.keys.keyId);
      }
    },
    [clientOf, queryClient],
  );
}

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
    if (client === null) throw new ServerUnavailable();
    return client;
  };
  const rollback = (context: Rollback | undefined): void => {
    if (context?.previous !== undefined) writeCards(queryClient, context.key, context.previous);
  };

  const done = useMutation({
    meta: INLINE_ERROR,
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
    done: (source, id) =>
      done.mutateAsync({ source, id }).then(
        () => null,
        (cause: unknown) => ({ cause }),
      ),
  };
}
