import { listClientDirectoriesRoute, listClientMachinesRoute } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useRef } from 'react';

import { callRoute } from '../../auth/api.js';
import { useKeys } from '../../keys/index.js';
import {
  MACHINE_PRESENCE_FEATURE,
  PRESENCE_REFRESH_MS,
  boardKey,
  featuresOf,
} from '../../routes/board/board-data.js';
import { attempt } from '../../routes/board/card-model.js';
import { parseTime } from '../../routes/board/format.js';
import { useNow } from '../../routes/board/clock.js';
import { useServers } from '../../servers/index.js';
import type { ServerClient } from '../../transport/client.js';
import {
  groupsOf,
  type MachineDirectories,
  type RunsOnGroup,
  type RunsOnMachine,
  type RunsOnState,
} from './runs-on-model.js';

export interface RunsOnData {
  readonly state: RunsOnState;
  readonly groups: readonly RunsOnGroup[];
  readonly loaded: boolean;
  readonly now: number;
}

interface MachineSnapshot {
  readonly machines: readonly RunsOnMachine[];
  readonly onlineWithinSeconds: number | null;
}

const UNREADABLE_DIRECTORY = 'Unreadable directory';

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
  const presence = features.includes(MACHINE_PRESENCE_FEATURE);
  const enabled = keys !== null && clientRef.current !== null && supported;
  const base = [...boardKey(scope, keyId), 'runs-on'] as const;

  const machines = useQuery({
    queryKey: [...base, 'machines'],
    enabled,
    refetchInterval: presence ? PRESENCE_REFRESH_MS : false,
    queryFn: async (): Promise<MachineSnapshot> => {
      const client = clientRef.current;
      if (client === null) return { machines: [], onlineWithinSeconds: null };
      const answer = await callRoute(
        client,
        listClientMachinesRoute,
        presence ? { withPresence: 'true' } : {},
      );
      return {
        machines: answer.machines
          .filter((machine) => machine.revokedAt === null)
          .map((machine) => ({ name: machine.name, lastSeenAt: parseTime(machine.lastSeenAt) })),
        onlineWithinSeconds: presence ? (answer.onlineWithinSeconds ?? null) : null,
      };
    },
  });

  const names = machines.data?.machines.map((machine) => machine.name) ?? [];
  const listings = useQueries({
    queries: names.map((machine) => ({
      queryKey: [...base, 'directories', machine, projectId],
      enabled,
      queryFn: async (): Promise<readonly { id: string; path: string }[]> => {
        const client = clientRef.current;
        if (client === null || keys === null) return [];
        const answer = await callRoute(client, listClientDirectoriesRoute, {
          machine,
          ...(projectId === '' ? {} : { project: projectId }),
        });
        return Promise.all(
          answer.directories.map(async (directory) => ({
            id: directory.id,
            path:
              (await attempt(keys, bindings.directoryPath(directory.id), directory.path)) ??
              UNREADABLE_DIRECTORY,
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
        : listing.isError
          ? { status: 'failed' }
          : { status: 'ready', directories: listing.data },
    );
  });
  const groups = groupsOf(
    machines.data?.machines ?? [],
    byMachine,
    machines.data?.onlineWithinSeconds ?? null,
    now,
  );

  if (!known || keys === null) return { state: 'loading', groups: [], loaded: false, now };
  if (!supported) return { state: 'unsupported', groups: [], loaded: true, now };
  if (machines.isError) return { state: 'machines-failed', groups: [], loaded: false, now };
  if (machines.data === undefined) return { state: 'loading', groups: [], loaded: false, now };
  if (machines.data.machines.length === 0)
    return { state: 'no-machine', groups: [], loaded: true, now };
  return {
    state: 'ready',
    groups,
    loaded: listings.every((listing) => !listing.isPending),
    now,
  };
}
