import {
  createClientTaskRoute,
  listClientSchedulesRoute,
  sharedClientAgentsRoute,
  type UiTask,
  type UiTaskCreate,
} from '@rumo/contract';
import { bindings, type Keys } from '@rumo/sealing';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef } from 'react';

import { INLINE_ERROR } from '../app/query-client.js';
import { callRoute, CREATE_TIMEOUT_MS } from '../auth/api.js';
import { useKeys } from '../keys/index.js';
import { featuresOf, useServers } from '../servers/index.js';
import { ServerUnavailable, type ServerClient } from '../transport/client.js';
import { withDeadline } from '../transport/deadline.js';
import { fetchProjectEntries } from '../projects/fetch-projects.js';
import { DEPENDENCIES_FEATURE, FOLLOW_UP_FEATURE, boardKey } from '../tasks/task-list.js';
import { attempt } from '../tasks/card-model.js';
import { parseSharedAgents, type SharedAgent } from '../tasks/agents-model.js';
import { useMachineCatalogs, type MachineCatalogs } from '../components/machines/index.js';
import { lanesByMachineOf, type Lane } from '../tasks/catalog-model.js';

export interface Option {
  readonly id: string;
  readonly label: string;
}

export interface ProjectOption extends Option {
  readonly isDefault: boolean;
  readonly icon: string | null;
}

export interface NewTaskOptions {
  readonly projects: readonly ProjectOption[];
  readonly lanesByMachine: ReadonlyMap<string, readonly Lane[]> | undefined;
  readonly agents: readonly SharedAgent[] | undefined;
  readonly catalogs: MachineCatalogs | undefined;
  readonly schedules: readonly Option[];
  readonly directoriesEnabled: boolean;
  readonly dependenciesEnabled: boolean;
  readonly followUpStartEnabled: boolean;
  readonly create: (request: UiTaskCreate) => Promise<UiTask | null>;
  readonly creating: boolean;
  readonly serverId: string;
  readonly keys: Keys;
}

export function useNewTaskOptions(): NewTaskOptions | null {
  const { active, clientOf, connectionOf } = useServers();
  const { state } = useKeys();
  const queryClient = useQueryClient();
  const serverId = active?.id ?? null;
  const keys = state.status === 'unlocked' ? state.keys : null;
  const clientRef = useRef<ServerClient | null>(null);
  clientRef.current = serverId === null ? null : clientOf(serverId);
  const scope = serverId ?? '';
  const keyId = keys?.keyId ?? '';
  const features = serverId === null ? [] : featuresOf(connectionOf(serverId));
  const enabled = keys !== null && clientRef.current !== null;
  const base = [...boardKey(scope, keyId), 'new-task'] as const;

  const projects = useQuery({
    queryKey: [...base, 'projects'],
    enabled: enabled && features.includes('projects'),
    queryFn: async (): Promise<ProjectOption[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const entries = await fetchProjectEntries(client, keys);
      return entries
        .filter((entry) => !entry.archived)
        .map((entry) => ({
          id: entry.id,
          label: entry.label,
          isDefault: entry.isDefault,
          icon: entry.icon,
        }));
    },
  });

  const catalogs = useMachineCatalogs();
  const lanesByMachine = useMemo(
    () => (catalogs.data === undefined ? undefined : lanesByMachineOf(catalogs.data)),
    [catalogs.data],
  );

  const agents = useQuery({
    queryKey: [...base, 'shared-agents'],
    enabled: enabled && features.includes('shared-agents'),
    queryFn: async (): Promise<readonly SharedAgent[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const { document } = await callRoute(client, sharedClientAgentsRoute, {});
      if (document === null) return [];
      const text = await attempt(keys, bindings.sharedAgents(document.version), document.document);
      return parseSharedAgents(text);
    },
  });

  const schedules = useQuery({
    queryKey: [...base, 'schedules'],
    enabled: enabled && features.includes('schedules'),
    queryFn: async (): Promise<Option[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const answer = await callRoute(client, listClientSchedulesRoute, {});
      return Promise.all(
        answer.schedules.map(async (schedule) => ({
          id: schedule.id,
          label:
            (await attempt(keys, bindings.title({ schedule: schedule.id }), schedule.title)) ??
            'Unreadable schedule',
        })),
      );
    },
  });

  const mutation = useMutation({
    mutationFn: async (request: UiTaskCreate): Promise<UiTask | null> => {
      const client = clientRef.current;
      if (client === null) throw new ServerUnavailable();
      const { task } = await withDeadline(CREATE_TIMEOUT_MS, undefined, (signal) =>
        callRoute(client, createClientTaskRoute, request, { signal }),
      );
      return task;
    },
    meta: INLINE_ERROR,
    // A try whose answer was lost may still have made the task. Success reloads from the client.
    onError: () => void queryClient.invalidateQueries({ queryKey: boardKey(scope, keyId) }),
  });

  if (serverId === null || keys === null) return null;
  return {
    serverId,
    keys,
    projects: projects.data ?? [],
    lanesByMachine,
    agents: agents.data,
    catalogs: catalogs.data,
    schedules: schedules.data ?? [],
    directoriesEnabled: features.includes('directories'),
    dependenciesEnabled: features.includes(DEPENDENCIES_FEATURE),
    followUpStartEnabled: features.includes(FOLLOW_UP_FEATURE),
    create: mutation.mutateAsync,
    creating: mutation.isPending,
  };
}
