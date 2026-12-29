import { sharedClientAgentsRoute } from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { useQuery } from '@tanstack/react-query';

import { usePage } from '../../pages/index.js';
import { parseSharedAgents, type SharedAgent } from '../../tasks/agents-model.js';
import { referencePoll } from '../../tasks/task-list.js';

export function useSharedAgents() {
  const page = usePage();
  const offered = page?.features.includes('shared-agents') === true;
  const query = useQuery({
    queryKey: [...(page?.base ?? []), 'shared-agents'],
    enabled: page !== null && offered,
    refetchInterval: referencePoll,
    queryFn: async ({ signal }): Promise<SharedAgent[] | 'unreadable'> => {
      if (page === null) return [];
      const { document } = await page.call(sharedClientAgentsRoute, {}, { signal });
      if (document === null) return [];
      try {
        const text = await open(
          page.keys,
          bindings.sharedAgents(document.version),
          document.document,
        );
        return [...parseSharedAgents(text)];
      } catch {
        return 'unreadable';
      }
    },
  });
  return { page, offered, query };
}
