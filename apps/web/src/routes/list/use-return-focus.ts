import { useCallback, useEffect, useRef, type MouseEvent, type RefObject } from 'react';

const OWNER_ACTS = ['pointerdown', 'keydown', 'focusin'] as const;

const onOwnerAct = (act: () => void): (() => void) => {
  OWNER_ACTS.forEach((type) => document.addEventListener(type, act, true));
  return () => OWNER_ACTS.forEach((type) => document.removeEventListener(type, act, true));
};

const lost = (button: HTMLButtonElement): boolean => {
  const active = document.activeElement;
  return (
    active === null || active === document.body || active === button || active.matches(':disabled')
  );
};

function giveBack(panel: HTMLElement, button: HTMLButtonElement): () => void {
  let stop = (): void => undefined;
  const attempt = (): void => {
    // The error line draws its Try again anew after every failure.
    const target = button.isConnected
      ? button
      : [...panel.querySelectorAll('button')].find(
          (other) => other.textContent === button.textContent,
        );
    if (target === undefined || target.disabled) return;
    stop();
    if (lost(button)) target.focus({ preventScroll: true });
  };
  const observer = new MutationObserver(attempt);
  observer.observe(panel, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['disabled'],
  });
  const forget = onOwnerAct(() => stop());
  stop = () => {
    observer.disconnect();
    forget();
  };
  // A button that was never disabled changes nothing the observer would see.
  const frame = requestAnimationFrame(attempt);
  return () => {
    cancelAnimationFrame(frame);
    stop();
  };
}

export function useReturnFocus(panel: RefObject<HTMLElement | null>): {
  press(event: MouseEvent): void;
  watch(call: Promise<boolean>): Promise<boolean>;
} {
  const pressed = useRef<HTMLButtonElement | null>(null);
  const cancel = useRef<() => void>(() => undefined);
  useEffect(() => () => cancel.current(), []);
  const press = useCallback((event: MouseEvent): void => {
    pressed.current = event.target instanceof Element ? event.target.closest('button') : null;
  }, []);
  const watch = useCallback(
    async (call: Promise<boolean>): Promise<boolean> => {
      const button = pressed.current;
      pressed.current = null;
      if (button === null) return call;
      cancel.current();
      let moved = false;
      const forget = onOwnerAct(() => {
        moved = true;
      });
      cancel.current = forget;
      const done = await call;
      forget();
      if (!done && !moved && panel.current !== null) {
        cancel.current = giveBack(panel.current, button);
      }
      return done;
    },
    [panel],
  );
  return { press, watch };
}
