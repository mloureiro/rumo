import { useLayoutEffect, type RefObject } from 'react';

export function useSyncedPulse(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!active || element === null || typeof element.getAnimations !== 'function') return;
    for (const animation of element.getAnimations({ subtree: true })) animation.startTime = 0;
  }, [ref, active]);
}
