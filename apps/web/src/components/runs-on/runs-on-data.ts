import { advertisedCliClientMachinesRoute, listClientDirectoriesRoute } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';

import { callRoute } from '../../auth/api.js';
import { useKeys } from '../../keys/index.js';
import { boardKey, referencePoll } from '../../tasks/task-list.js';
import { attempt } from '../../tasks/card-model.js';
import { useNow } from '../../time/clock.js';
import { featuresOf, useServers } from '../../servers/index.js';
import type { ServerClient } from '../../transport/client.js';
import { useMachinePresence } from '../machines/index.js';
import {
  allRefused,
  anyMachineCanTake,
  groupsOf,
  hasDirectory,
  isConnected,
  offlineConsequence,
  refusalOf,
  type OfflineConsequence,
  type MachineDirectories,
  type RunsOnDirectory,
  type RunsOnGroup,
  type RunsOnState,
} from './runs-on-model.js';

export interface RunsOnData {
  readonly state: RunsOnState;
  readonly groups: readonly RunsOnGroup[];
  readonly loaded: boolean;
  readonly now: number;
  readonly hasDirectory: boolean;
  readonly anyMachineCanTake: boolean;
  readonly allRefused: string | undefined;
  readonly refusals: ReadonlyMap<string, string>;
  readonly offline: OfflineConsequence | null;
}

export const UNREADABLE_DIRECTORY = 'Unreadable directory';

export function useRunsOnData(projectId: string): RunsOnData {
  const { active, clientOf, connectionOf } = useServers();
  const { state } = useKeys();
  const now = useNow();
  const serverId = active?.id ?? null;
  const keys = state.status === 'unlocked' ? state.keys : null;
  const clientRef = useRef<ServerClient | null>(null);
  clientRef.current = serverId === null ? null : clientOf(serverId);
  const scope = serverId ?? '';
  const keyId = keys?.keyId ?? '';
  const connection = serverId === null ? null : connectionOf(serverId);
  const known = connection !== null && 'server' in connection;
  const features = connection === null ? [] : featuresOf(connection);
  const supported = features.includes('directories');
  const withLastUsed = features.includes('project-directories');
  const enabled = keys !== null && clientRef.current !== null && supported;
  const base = [...boardKey(scope, keyId), 'runs-on'] as const;

  const presence = useMachinePresence();
  const machines = presence.machines?.map((entry) => ({
    name: entry.machine.name,
    lastSeenAt: entry.lastSeenAt,
    clientStatus: entry.machine.clientStatus,
    clientVersion: entry.machine.clientVersion,
    ...(entry.stopped ? { stopped: entry.stopped } : {}),
  }));

  const advertised = useQuery({
    queryKey: [...base, 'advertised-cli'],
    enabled:
      enabled && machines?.some((machine) => machine.clientStatus === 'incompatible') === true,
    queryFn: async ({ signal }): Promise<string | null> => {
      const client = clientRef.current;
      if (client === null) return null;
      return (await callRoute(client, advertisedCliClientMachinesRoute, {}, { signal })).version;
    },
  });
  const versionToInstall = advertised.data ?? null;
  const refusals = new Map<string, string>();
  for (const machine of machines ?? []) {
    const refused = refusalOf(machine, versionToInstall);
    if (refused !== undefined) refusals.set(machine.name, refused);
  }

  const names = machines?.map((machine) => machine.name) ?? [];
  const listings = useQueries({
    queries: names.map((machine) => ({
      queryKey: [...base, 'directories', machine, projectId, withLastUsed],
      enabled,
      refetchInterval: referencePoll,
      queryFn: async ({ signal }): Promise<readonly RunsOnDirectory[]> => {
        const client = clientRef.current;
        if (client === null || keys === null) return [];
        const answer = await callRoute(
          client,
          listClientDirectoriesRoute,
          {
            machine,
            ...(projectId === '' ? {} : { project: projectId }),
            ...(withLastUsed ? { withLastUsed: 'true' as const } : {}),
          },
          { signal },
        );
        return Promise.all(
          answer.directories.map(async (directory) => ({
            id: directory.id,
            path:
              (await attempt(keys, bindings.directoryPath(directory.id), directory.path)) ??
              UNREADABLE_DIRECTORY,
            ...(directory.lastUsedAt === undefined ? {} : { lastUsedAt: directory.lastUsedAt }),
          })),
        );
      },
    })),
  });

  const byMachine = new Map<string, MachineDirectories>();
  names.forEach((name, index) => {
    const listing = listings[index];
    byMachine.set(
      name,
      listing === undefined || listing.isPending
        ? { status: 'loading' }
        : listing.isLoadingError
          ? { status: 'failed' }
          : { status: 'ready', directories: listing.data },
    );
  });
  const groups = groupsOf(
    machines ?? [],
    byMachine,
    presence.onlineWithinSeconds,
    now,
    versionToInstall,
  );

  const open = {
    hasDirectory: true,
    anyMachineCanTake: true,
    allRefused: undefined,
    refusals,
    offline: null,
  };
  if (!known || keys === null) return { state: 'loading', groups: [], loaded: false, now, ...open };
  if (!supported) return { state: 'unsupported', groups: [], loaded: true, now, ...open };
  if (presence.failed && machines === undefined) {
    return { state: 'machines-failed', groups: [], loaded: false, now, ...open };
  }
  if (machines === undefined) return { state: 'loading', groups: [], loaded: false, now, ...open };
  if (machines.length === 0) return { state: 'no-machine', groups: [], loaded: true, now, ...open };
  return {
    state: 'ready',
    groups,
    loaded: listings.every((listing) => !listing.isPending),
    now,
    hasDirectory: hasDirectory(groups),
    anyMachineCanTake: withLastUsed ? anyMachineCanTake(groups) : true,
    allRefused: allRefused(groups),
    refusals,
    offline: offlineConsequence(groups, isConnected(machines, presence.onlineWithinSeconds, now)),
  };
}
