import { catalogsClientMachinesRoute } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { useQuery } from '@tanstack/react-query';

import { usePage } from '../../pages/index.js';
import { attempt } from '../../tasks/card-model.js';
import { boardKey, referencePoll } from '../../tasks/task-list.js';

export type MachineCatalogs = ReadonlyMap<string, string | null>;

export function useMachineCatalogs() {
  const page = usePage();
  return useQuery({
    queryKey: [...(page === null ? [] : boardKey(page.serverId, page.keys.keyId)), 'catalogs'],
    enabled: page !== null,
    refetchInterval: referencePoll,
    queryFn: async ({ signal }): Promise<MachineCatalogs> => {
      const published = new Map<string, string | null>();
      if (page === null) return published;
      const answer = await page.call(catalogsClientMachinesRoute, {}, { signal });
      for (const entry of answer.catalogs) {
        if (entry.catalog === null) continue;
        published.set(
          entry.name,
          await attempt(
            page.keys,
            bindings.machineDocument('machine.catalog', entry.name),
            entry.catalog,
          ),
        );
      }
      return published;
    },
  });
}
