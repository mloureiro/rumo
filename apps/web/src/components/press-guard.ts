import { useCallback, useLayoutEffect, useRef } from 'react';

const IGNORE_PRESS_MS = 500;

export function usePressGuard(shown: string): (event: { readonly detail: number }) => boolean {
  const before = useRef(shown);
  const until = useRef(0);
  useLayoutEffect(() => {
    if (before.current === shown) return;
    before.current = shown;
    until.current = performance.now() + IGNORE_PRESS_MS;
  }, [shown]);
  // A click made with a key or a screen reader has a detail of 0.
  return useCallback((event) => event.detail > 0 && performance.now() < until.current, []);
}
