import { MutationCache, QueryClient } from '@tanstack/react-query';

import type { ToastLife } from '../components/toasts.js';

export interface WriteFeedback {
  onError(error: unknown, life: ToastLife): void;
}

export const INLINE_ERROR = { inlineError: true } as const;

const toastLifeOf = (inlineError: unknown): ToastLife =>
  inlineError === true ? 'brief' : 'lasting';

export const createQueryClient = (feedback?: WriteFeedback): QueryClient => {
  const client: QueryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) => {
        feedback?.onError(error, toastLifeOf(mutation.meta?.inlineError));
      },
      onSuccess: () => void client.invalidateQueries(),
    }),
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return client;
};
