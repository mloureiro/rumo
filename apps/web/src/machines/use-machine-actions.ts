import {
  issueClientMachineRoute,
  revokeClientMachineRoute,
  setGrantClientMachineRoute,
} from '@rumo/contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '../../app/query-client.js';
import { machinePresenceKey } from '../../components/machines/index.js';
import { usePage } from '../../pages/index.js';

export interface MachineActions {
  readonly grants: boolean;
  issue(name: string): Promise<string>;
  revoke(name: string): Promise<unknown>;
  setGrant(name: string, grant: boolean): Promise<unknown>;
}

export function useMachineActions(): MachineActions | null {
  const page = usePage();
  const queryClient = useQueryClient();
  const settled = (): Promise<void> =>
    queryClient.invalidateQueries({
      queryKey: page === null ? [] : machinePresenceKey(page.serverId, page.keys.keyId),
    });
  const issue = useMutation({
    mutationFn: async (name: string) =>
      (await (page as NonNullable<typeof page>).call(issueClientMachineRoute, { name })).token,
    onSettled: settled,
    gcTime: 0,
    meta: INLINE_ERROR,
  });
  const revoke = useMutation({
    mutationFn: (name: string) =>
      (page as NonNullable<typeof page>).call(revokeClientMachineRoute, { name }),
    onSettled: settled,
    meta: INLINE_ERROR,
  });
  const grant = useMutation({
    mutationFn: (input: { name: string; grant: boolean }) =>
      (page as NonNullable<typeof page>).call(setGrantClientMachineRoute, input),
    onSettled: settled,
    meta: INLINE_ERROR,
  });

  if (page === null) return null;
  return {
    grants: page.features.includes('machine-grant'),
    issue: (name) => issue.mutateAsync(name).finally(() => issue.reset()),
    revoke: (name) => revoke.mutateAsync(name),
    setGrant: (name, value) => grant.mutateAsync({ name, grant: value }),
  };
}
