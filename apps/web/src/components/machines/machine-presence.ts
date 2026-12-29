import { listClientMachinesRoute, type RouteResponse } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';

import { usePage } from '../../pages/index.js';
import { boardKey } from '../../tasks/task-list.js';
import { useNow } from '../../time/clock.js';
import { parseTime } from '../../time/format.js';
import { loadFailed } from '../LoadFailed.js';
import { isOnline } from '../runs-on/runs-on-model.js';

export const MACHINE_PRESENCE_FEATURE = 'machine-presence';
export const PRESENCE_REFRESH_MS = 60_000;

export type UiMachine = RouteResponse<typeof listClientMachinesRoute>['machines'][number];

export interface PresentMachine {
  readonly machine: UiMachine;
  readonly lastSeenAt: number | null;
  readonly online: boolean | null;
}

export interface MachinePresence {
  readonly machines: readonly PresentMachine[] | undefined;
  readonly failed: boolean;
  readonly onlineWithinSeconds: number | null;
}

export const machinePresenceKey = (serverId: string, keyId: string): readonly unknown[] => [
  ...boardKey(serverId, keyId),
  'page',
  'machine-presence',
];

interface Snapshot {
  readonly machines: readonly UiMachine[];
  readonly onlineWithinSeconds: number | null;
}

export function useMachinePresence(): MachinePresence {
  const page = usePage();
  const now = useNow();
  const presence = page?.features.includes(MACHINE_PRESENCE_FEATURE) === true;
  const list = useQuery({
    queryKey: [
      ...(page === null ? [] : machinePresenceKey(page.serverId, page.keys.keyId)),
      presence,
    ],
    enabled: page !== null,
    refetchInterval: presence ? PRESENCE_REFRESH_MS : false,
    queryFn: async ({ signal }): Promise<Snapshot> => {
      if (page === null) return { machines: [], onlineWithinSeconds: null };
      const answer = await page.call(
        listClientMachinesRoute,
        presence ? { withPresence: 'true' } : {},
        { signal },
      );
      return {
        machines: answer.machines.filter((machine) => machine.revokedAt === null),
        onlineWithinSeconds: presence ? (answer.onlineWithinSeconds ?? null) : null,
      };
    },
  });
  const within = list.data?.onlineWithinSeconds ?? null;
  return {
    machines: list.data?.machines.map((machine) => {
      const lastSeenAt = parseTime(machine.lastSeenAt);
      return {
        machine,
        lastSeenAt,
        online: within === null ? null : isOnline(lastSeenAt, within, now),
      };
    }),
    failed: loadFailed(list),
    onlineWithinSeconds: within,
  };
}
