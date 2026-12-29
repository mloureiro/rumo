import {
  listClientPasskeysRoute,
  registerClientPasskeyRoute,
  registerOptionsClientPasskeyRoute,
  removeClientPasskeyRoute,
} from '@rumo/contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { INLINE_ERROR } from '../../app/query-client.js';
import { createPasskey, PasskeyCancelled, webAuthnAvailable } from '../../auth/webauthn.js';
import { loadFailed } from '../../components/index.js';
import { usePage } from '../../pages/index.js';

export type AddResult = 'added' | 'cancelled';

export interface PasskeysData {
  readonly passkeys: readonly {
    readonly id: string;
    readonly name: string;
    readonly createdAt: string;
    readonly lastUsedAt: string | null;
  }[];
  readonly loaded: boolean;
  readonly failed: boolean;
  readonly available: boolean;
  reload(): Promise<unknown>;
  add(name: string): Promise<AddResult>;
  remove(id: string): Promise<unknown>;
}

export function usePasskeys(): PasskeysData | null {
  const page = usePage();
  const queryClient = useQueryClient();
  const key = [...(page?.base ?? []), 'passkeys'];
  const list = useQuery({
    queryKey: key,
    enabled: page !== null,
    queryFn: async ({ signal }) =>
      page === null ? [] : (await page.call(listClientPasskeysRoute, {}, { signal })).passkeys,
  });
  const settled = (): Promise<void> => queryClient.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: async (name: string): Promise<AddResult> => {
      const current = page as NonNullable<typeof page>;
      const { options, flow } = await current.call(registerOptionsClientPasskeyRoute, {});
      try {
        const response = await createPasskey(options);
        await current.call(registerClientPasskeyRoute, { flow, response, name });
        return 'added';
      } catch (error) {
        if (error instanceof PasskeyCancelled) return 'cancelled';
        throw error;
      }
    },
    onSettled: settled,
    meta: INLINE_ERROR,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      (page as NonNullable<typeof page>).call(removeClientPasskeyRoute, { id }),
    onSettled: settled,
    meta: INLINE_ERROR,
  });
  if (page === null) return null;
  return {
    passkeys: list.data ?? [],
    loaded: list.data !== undefined,
    failed: loadFailed(list),
    available: webAuthnAvailable(),
    reload: () => list.refetch(),
    add: (name) => add.mutateAsync(name),
    remove: (id) => remove.mutateAsync(id),
  };
}
