import { summaryClientAccountRoute } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';

import { usePage } from '../../pages/index.js';

export const ACCOUNT_SUMMARY_KEY = 'account-summary';

export function useAccountSummary(enabled = true) {
  const page = usePage();
  return useQuery({
    queryKey: [...(page?.base ?? []), ACCOUNT_SUMMARY_KEY],
    enabled: page !== null && enabled,
    queryFn: async ({ signal }) =>
      page === null ? null : page.call(summaryClientAccountRoute, {}, { signal }),
  });
}
