import { useLayoutEffect, type RefObject } from 'react';

const PULSE_ANIMATION = 'rumo-live-pulse';

export function useSyncedPulse(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!active || element === null || typeof element.getAnimations !== 'function') return;
    for (const animation of element.getAnimations({ subtree: true })) animation.startTime = 0;

    const syncStarted = (event: AnimationEvent): void => {
      if (event.animationName !== PULSE_ANIMATION || !(event.target instanceof Element)) return;
      for (const animation of event.target.getAnimations()) animation.startTime = 0;
    };
    element.addEventListener('animationstart', syncStarted);
    return () => element.removeEventListener('animationstart', syncStarted);
  }, [ref, active]);
}
