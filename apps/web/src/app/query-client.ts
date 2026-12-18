import { MutationCache, QueryClient } from '@tanstack/react-query';

import type { ToastLife } from '../components/toasts.js';

export interface WriteFeedback {
  onError(error: unknown, life: ToastLife): void;
}

export const INLINE_ERROR = { errorShown: 'inline' } as const;
export const INLINE_ERROR_AND_TOAST = { errorShown: 'inline-and-toast' } as const;

const toastLifeOf = (errorShown: unknown): ToastLife | null => {
  if (errorShown === INLINE_ERROR.errorShown) return null;
  if (errorShown === INLINE_ERROR_AND_TOAST.errorShown) return 'brief';
  return 'lasting';
};

export const createQueryClient = (feedback?: WriteFeedback): QueryClient => {
  const client: QueryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) => {
        const life = toastLifeOf(mutation.meta?.errorShown);
        if (life !== null) feedback?.onError(error, life);
      },
      onSuccess: () => void client.invalidateQueries(),
    }),
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return client;
};
