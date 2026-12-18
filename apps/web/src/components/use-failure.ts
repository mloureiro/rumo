import { useCallback, useState } from 'react';

import { useToasts } from './toasts.js';

export interface Failure<K> {
  readonly key: K;
  readonly sentence: string;
}

export interface FailureState<K> {
  readonly failure: Failure<K> | null;
  report(sentence: string, key: K): void;
  clear(): void;
}

export function useFailure<K = void>(): FailureState<K> {
  const toasts = useToasts();
  const [failure, setFailure] = useState<Failure<K> | null>(null);
  const report = useCallback(
    (sentence: string, key: K): void => {
      setFailure({ key, sentence });
      toasts.push(sentence, 'brief');
    },
    [toasts],
  );
  const clear = useCallback((): void => setFailure(null), []);
  return { failure, report, clear };
}
