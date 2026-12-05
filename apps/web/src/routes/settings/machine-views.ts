import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { useMachinePresence } from '../../components/machines/index.js';
import { usePage } from '../../pages/index.js';
import { decryptMachine, type MachineView } from './machine-model.js';

export interface MachineViews {
  readonly machines: readonly MachineView[] | undefined;
  readonly failed: boolean;
}

export function useMachineViews(): MachineViews {
  const page = usePage();
  const presence = useMachinePresence();
  const listed = presence.machines?.map((entry) => entry.machine);
  const views = useQuery({
    queryKey: [
      ...(page?.base ?? []),
      'settings-machine-usage',
      listed?.map((machine) => [machine.name, machine.usage, machine.grant, machine.clientStatus]),
    ],
    enabled: page !== null && listed !== undefined,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<MachineView[]> => {
      if (page === null || listed === undefined) return [];
      return Promise.all(listed.map((machine) => decryptMachine(page.keys, machine)));
    },
  });
  return { machines: views.data, failed: presence.failed };
}
