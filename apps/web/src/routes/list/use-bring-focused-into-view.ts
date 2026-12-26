import { useCallback, useEffect, useRef, type FocusEvent } from 'react';

// A touch press focuses after its pointerup, so the press ends with the click.
const ENDS = ['keyup', 'click', 'pointercancel'] as const;

export function useBringFocusedIntoView(): (event: FocusEvent) => void {
  const following = useRef(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Tab') following.current = true;
    };
    const onPress = (): void => {
      following.current = true;
    };
    const onEnd = (): void => {
      following.current = false;
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    ENDS.forEach((type) => document.addEventListener(type, onEnd, true));
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
      ENDS.forEach((type) => document.removeEventListener(type, onEnd, true));
    };
  }, []);
  // Browsers leave a focused field where it is while any of it shows, under the answer bar too.
  return useCallback(({ target }: FocusEvent): void => {
    const owner = following.current;
    following.current = false;
    if (
      owner &&
      target.matches(':focus-visible') &&
      target.closest('[data-pinned-panel], .rumo-task-error') === null
    ) {
      target.scrollIntoView({ block: 'nearest' });
    }
  }, []);
}
