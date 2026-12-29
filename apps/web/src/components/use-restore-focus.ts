import { useEffect, useRef, type RefObject } from 'react';

// Chromium drops the focus of a button that turns disabled and does not give it back.
export function useRestoreFocus(button: RefObject<HTMLButtonElement | null>, held: boolean): void {
  const wasHeld = useRef(false);
  useEffect(() => {
    const returned = wasHeld.current && !held;
    wasHeld.current = held;
    if (returned && document.activeElement === document.body) button.current?.focus();
  }, [button, held]);
}
