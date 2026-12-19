import { MutationCache, QueryClient } from '@tanstack/react-query';

export interface WriteFeedback {
  onError(error: unknown): void;
}

export const INLINE_ERROR = { inlineError: true } as const;

export const createQueryClient = (feedback?: WriteFeedback): QueryClient => {
  const client: QueryClient = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) => {
        if (mutation.meta?.inlineError !== true) feedback?.onError(error);
      },
      onSuccess: () => void client.invalidateQueries(),
    }),
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return client;
};
