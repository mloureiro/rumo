import { useLayoutEffect, useRef, type RefObject } from 'react';

import { tokens } from '../../theme/tokens.js';

export const translationOf = (element: Element): number => {
  const { transform } = getComputedStyle(element);
  return transform === '' || transform === 'none' ? 0 : new DOMMatrix(transform).m42;
};

export function useMakeRoom(container: RefObject<HTMLElement | null>, active: boolean): void {
  const tops = useRef(new WeakMap<Element, number>());
  useLayoutEffect(() => {
    const root = container.current;
    if (!active || root === null) {
      tops.current = new WeakMap();
      return;
    }
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const origin = root.getBoundingClientRect().top;
    for (const card of root.querySelectorAll<HTMLElement>('[data-card]:not([data-away])')) {
      const shown = translationOf(card);
      const top = card.getBoundingClientRect().top - shown - origin;
      const was = tops.current.get(card);
      tops.current.set(card, top);
      if (still || was === undefined || was === top) continue;
      card.animate?.([{ transform: `translateY(${was - top + shown}px)` }, { transform: 'none' }], {
        duration: tokens.duration.shift,
        easing: tokens.ease.standard,
      });
    }
  });
}
