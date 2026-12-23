import {
  catalogsClientMachinesRoute,
  createClientTaskRoute,
  listClientSchedulesRoute,
  sharedClientAgentsRoute,
  type UiTaskCreate,
} from '@rumo/contract';
import { bindings, type Keys } from '@rumo/sealing';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import { INLINE_ERROR } from '../app/query-client.js';
import { callRoute } from '../auth/api.js';
import { useKeys } from '../keys/index.js';
import { featuresOf, useServers } from '../servers/index.js';
import { ServerUnavailable, type ServerClient } from '../transport/client.js';
import { fetchProjectEntries } from '../projects/fetch-projects.js';
import { DEPENDENCIES_FEATURE, FOLLOW_UP_FEATURE, boardKey } from '../tasks/task-list.js';
import { attempt } from '../tasks/card-model.js';
import { parseSharedAgents } from '../tasks/agents-model.js';
import { lanesOf, type Lane } from '../tasks/catalog-model.js';

export interface Option {
  readonly id: string;
  readonly label: string;
}

export interface ProjectOption extends Option {
  readonly isDefault: boolean;
}

export interface NewTaskOptions {
  readonly projects: readonly ProjectOption[];
  readonly lanesByMachine: ReadonlyMap<string, readonly Lane[]> | undefined;
  readonly agents: readonly string[] | undefined;
  readonly schedules: readonly Option[];
  readonly directoriesEnabled: boolean;
  readonly dependenciesEnabled: boolean;
  readonly followUpStartEnabled: boolean;
  readonly create: (request: UiTaskCreate) => Promise<void>;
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
        .map((entry) => ({ id: entry.id, label: entry.label, isDefault: entry.isDefault }));
    },
  });

  const catalogs = useQuery({
    queryKey: [...base, 'catalogs'],
    enabled,
    queryFn: async (): Promise<Map<string, readonly Lane[]>> => {
      const client = clientRef.current;
      const lanes = new Map<string, readonly Lane[]>();
      if (client === null || keys === null) return lanes;
      const answer = await callRoute(client, catalogsClientMachinesRoute, {});
      for (const entry of answer.catalogs) {
        const text = await attempt(
          keys,
          bindings.machineDocument('machine.catalog', entry.name),
          entry.catalog,
        );
        if (text !== null) lanes.set(entry.name, lanesOf(text));
      }
      return lanes;
    },
  });

  const agents = useQuery({
    queryKey: [...base, 'shared-agents'],
    enabled: enabled && features.includes('shared-agents'),
    queryFn: async (): Promise<string[]> => {
      const client = clientRef.current;
      if (client === null || keys === null) return [];
      const { document } = await callRoute(client, sharedClientAgentsRoute, {});
      if (document === null) return [];
      const text = await attempt(keys, bindings.sharedAgents(document.version), document.document);
      return parseSharedAgents(text).map((agent) => agent.name);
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
    mutationFn: async (request: UiTaskCreate): Promise<void> => {
      const client = clientRef.current;
      if (client === null) throw new ServerUnavailable();
      await callRoute(client, createClientTaskRoute, request);
    },
    meta: INLINE_ERROR,
    onSettled: () => queryClient.invalidateQueries({ queryKey: boardKey(scope, keyId) }),
  });

  if (serverId === null || keys === null) return null;
  return {
    serverId,
    keys,
    projects: projects.data ?? [],
    lanesByMachine: catalogs.data,
    agents: agents.data,
    schedules: schedules.data ?? [],
    directoriesEnabled: features.includes('directories'),
    dependenciesEnabled: features.includes(DEPENDENCIES_FEATURE),
    followUpStartEnabled: features.includes(FOLLOW_UP_FEATURE),
    create: mutation.mutateAsync,
    creating: mutation.isPending,
  };
}
