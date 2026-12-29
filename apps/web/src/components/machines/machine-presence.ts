import { listClientMachinesRoute, type RouteResponse } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQuery } from '@tanstack/react-query';

import { usePage } from '../../pages/index.js';
import { useServers } from '../../servers/index.js';
import { attempt } from '../../tasks/card-model.js';
import { boardKey } from '../../tasks/task-list.js';
import { useStreamState } from '../../tasks/use-event-stream.js';
import { useNow } from '../../time/clock.js';
import { parseTime } from '../../time/format.js';
import { loadFailed } from '../LoadFailed.js';
import { isOnline } from '../runs-on/runs-on-model.js';

export const MACHINE_PRESENCE_FEATURE = 'machine-presence';
export const PRESENCE_REFRESH_MS = 60_000;
export const MACHINES_POLL_MS = 15_000;

export type UiMachine = RouteResponse<typeof listClientMachinesRoute>['machines'][number];

export interface PresentMachine {
  readonly machine: UiMachine;
  readonly lastSeenAt: number | null;
  readonly online: boolean | null;
}

export interface MachinePresence {
  readonly machines: readonly PresentMachine[] | undefined;
  readonly revoked: readonly PresentMachine[];
  readonly failed: boolean;
  readonly onlineWithinSeconds: number | null;
}

export const machinePresenceKey = (serverId: string, keyId: string): readonly unknown[] => [
  ...boardKey(serverId, keyId),
  'page',
  'machine-presence',
];

export interface ListedMachine {
  readonly machine: UiMachine;
  readonly usage: string | null;
}

export interface MachineSnapshot {
  readonly machines: readonly ListedMachine[];
  readonly revoked: readonly UiMachine[];
  readonly onlineWithinSeconds: number | null;
}

export function useMachineList<T = MachineSnapshot>(select?: (snapshot: MachineSnapshot) => T) {
  const page = usePage();
  const { clientOf } = useServers();
  const stream = useStreamState(
    page?.serverId ?? '',
    page === null ? null : clientOf(page.serverId),
  );
  const presence = page?.features.includes(MACHINE_PRESENCE_FEATURE) === true;
  return useQuery({
    queryKey: [
      ...(page === null ? [] : machinePresenceKey(page.serverId, page.keys.keyId)),
      presence,
    ],
    enabled: page !== null,
    refetchInterval: (query) =>
      stream === 'open' && query.state.error === null ? PRESENCE_REFRESH_MS : MACHINES_POLL_MS,
    refetchOnWindowFocus: true,
    ...(select === undefined ? {} : { select }),
    queryFn: async ({ signal }): Promise<MachineSnapshot> => {
      if (page === null) return { machines: [], revoked: [], onlineWithinSeconds: null };
      const answer = await page.call(
        listClientMachinesRoute,
        presence ? { withPresence: 'true' } : {},
        { signal },
      );
      const listed = await Promise.all(
        answer.machines
          .filter((machine) => machine.revokedAt === null)
          .map(async (machine) => ({
            machine,
            usage: await attempt(
              page.keys,
              bindings.machineDocument('machine.usage', machine.name),
              machine.usage,
            ),
          })),
      );
      return {
        machines: listed,
        revoked: answer.machines.filter((machine) => machine.revokedAt !== null),
        onlineWithinSeconds: presence ? (answer.onlineWithinSeconds ?? null) : null,
      };
    },
  });
}

export function useMachinePresence(): MachinePresence {
  const now = useNow();
  const list = useMachineList();
  const within = list.data?.onlineWithinSeconds ?? null;
  return {
    machines: list.data?.machines.map(({ machine }) => {
      const lastSeenAt = parseTime(machine.lastSeenAt);
      return {
        machine,
        lastSeenAt,
        online: within === null ? null : isOnline(lastSeenAt, within, now),
      };
    }),
    revoked: (list.data?.revoked ?? []).map((machine) => ({
      machine,
      lastSeenAt: parseTime(machine.lastSeenAt),
      online: null,
    })),
    failed: loadFailed(list),
    onlineWithinSeconds: within,
  };
}
