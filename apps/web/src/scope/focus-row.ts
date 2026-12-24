import { useEffect, useRef, type RefObject } from 'react';

export const ITEM_SELECTOR = '[data-scope-item], .rumo-scope-failure button';

const scrollerOf = (row: HTMLElement): HTMLElement | null => {
  let box = row.parentElement;
  while (box !== null) {
    const { overflowY } = getComputedStyle(box);
    if (/auto|scroll/.test(overflowY) && box.scrollHeight > box.clientHeight) return box;
    if (box.getAttribute('role') === 'dialog') return null;
    box = box.parentElement;
  }
  return null;
};

export function focusRow(row: HTMLElement): void {
  row.focus({ preventScroll: true });
  const box = scrollerOf(row);
  if (box === null) return;
  const inside = box.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  if (at.bottom > inside.bottom) box.scrollTop += at.bottom - inside.bottom;
  else if (at.top < inside.top) box.scrollTop -= inside.top - at.top;
}

export const currentRowOf = (box: Element): HTMLElement | null =>
  box.querySelector<HTMLElement>('[data-scope-item][aria-current="true"]') ??
  box.querySelector<HTMLElement>(ITEM_SELECTOR);

export function useFocusWhen<E extends HTMLElement>(
  wanted: boolean,
  ready: boolean,
  done: () => void,
): RefObject<E | null> {
  const box = useRef<E>(null);
  const finish = useRef(done);
  finish.current = done;
  useEffect(() => {
    if (!wanted || !ready || box.current === null) return;
    const row =
      currentRowOf(box.current) ??
      box.current.closest('.rumo-scope-menu')?.querySelector<HTMLElement>(ITEM_SELECTOR) ??
      null;
    if (row !== null) focusRow(row);
    finish.current();
  }, [wanted, ready]);
  return box;
}
