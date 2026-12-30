import { setClientRunDefaultsRoute } from '@rumo/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '../app/query-client.js';
import { loadFailed } from '../components/LoadFailed.js';
import { usePage } from '../pages/use-page.js';
import { SETTINGS_POLL_MS } from '../pages/use-settings.js';
import { fetchRunDefaults } from './fetch-run-defaults.js';
import {
  RUN_DEFAULTS_FEATURE,
  withRunDefaultsChange,
  type RunDefaultsAnswer,
  type RunDefaultsChange,
} from './run-defaults-model.js';

export interface RunDefaultsData {
  readonly offered: boolean;
  readonly defaults: RunDefaultsAnswer | undefined;
  readonly failed: boolean;
  retry(): Promise<unknown>;
  set(change: RunDefaultsChange): Promise<void>;
}

export function useRunDefaults(): RunDefaultsData | null {
  const page = usePage();
  const queryClient = useQueryClient();
  const offered = page?.features.includes(RUN_DEFAULTS_FEATURE) === true;
  const key = [...(page?.base ?? []), 'run-defaults'];

  const query = useQuery({
    queryKey: key,
    enabled: page !== null && offered,
    refetchInterval: SETTINGS_POLL_MS,
    queryFn: ({ signal }) => fetchRunDefaults(page as NonNullable<typeof page>, { signal }),
  });

  const mutation = useMutation({
    meta: INLINE_ERROR,
    mutationFn: async (change: RunDefaultsChange): Promise<void> => {
      await (page as NonNullable<typeof page>).call(setClientRunDefaultsRoute, change);
    },
    onSuccess: (_answer, change) =>
      queryClient.setQueryData<RunDefaultsAnswer>(key, (current) =>
        current === undefined ? current : withRunDefaultsChange(current, change),
      ),
  });

  if (page === null) return null;
  return {
    offered,
    defaults: query.data,
    failed: loadFailed(query),
    retry: () => query.refetch(),
    set: (change) => mutation.mutateAsync(change),
  };
}
