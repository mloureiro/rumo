import { useLayoutEffect, useRef, type RefObject } from 'react';

// A button can go away by itself while it has the focus, which would leave it on the page's body.
export function useTitleWhenGone(
  title: RefObject<HTMLElement | null>,
): RefObject<HTMLButtonElement | null> {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const own = button.current;
    return () => {
      if (document.activeElement === own) title.current?.focus();
    };
  }, [title]);
  return button;
}
