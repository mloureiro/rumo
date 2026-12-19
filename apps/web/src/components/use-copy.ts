import { useEffect, useState } from 'react';

export type CopyState = 'idle' | 'copied' | 'refused';

const COPIED_MS = 2_000;

export function useCopy(text: string): { readonly state: CopyState; copy(): void } {
  const [state, setState] = useState<CopyState>('idle');
  useEffect(() => {
    if (state !== 'copied') return undefined;
    const timer = setTimeout(() => setState('idle'), COPIED_MS);
    return () => clearTimeout(timer);
  }, [state]);
  return {
    state,
    copy: () => {
      const write = navigator.clipboard?.writeText(text);
      if (write === undefined) {
        setState('refused');
        return;
      }
      write.then(
        () => setState('copied'),
        () => setState('refused'),
      );
    },
  };
}
