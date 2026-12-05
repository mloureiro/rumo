import { listClientDirectoriesRoute } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQueries } from '@tanstack/react-query';
import { useRef } from 'react';

import { callRoute } from '../../auth/api.js';
import { useKeys } from '../../keys/index.js';
import { boardKey, featuresOf } from '../../routes/board/board-data.js';
import { attempt } from '../../routes/board/card-model.js';
import { useNow } from '../../routes/board/clock.js';
import { useServers } from '../../servers/index.js';
import type { ServerClient } from '../../transport/client.js';
import { useMachinePresence } from '../machines/index.js';
import {
  groupsOf,
  type MachineDirectories,
  type RunsOnGroup,
  type RunsOnState,
} from './runs-on-model.js';

export interface RunsOnData {
  readonly state: RunsOnState;
  readonly groups: readonly RunsOnGroup[];
  readonly loaded: boolean;
  readonly now: number;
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
  const enabled = keys !== null && clientRef.current !== null && supported;
  const base = [...boardKey(scope, keyId), 'runs-on'] as const;

  const presence = useMachinePresence();
  const machines = presence.machines?.map((entry) => ({
    name: entry.machine.name,
    lastSeenAt: entry.lastSeenAt,
  }));

  const names = machines?.map((machine) => machine.name) ?? [];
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
  const groups = groupsOf(machines ?? [], byMachine, presence.onlineWithinSeconds, now);

  if (!known || keys === null) return { state: 'loading', groups: [], loaded: false, now };
  if (!supported) return { state: 'unsupported', groups: [], loaded: true, now };
  if (presence.failed) return { state: 'machines-failed', groups: [], loaded: false, now };
  if (machines === undefined) return { state: 'loading', groups: [], loaded: false, now };
  if (machines.length === 0) return { state: 'no-machine', groups: [], loaded: true, now };
  return {
    state: 'ready',
    groups,
    loaded: listings.every((listing) => !listing.isPending),
    now,
  };
}
