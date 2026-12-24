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

const topOf = (box: Element): number =>
  box.querySelector('header')?.getBoundingClientRect().bottom ?? box.getBoundingClientRect().top;

export function focusRow(row: HTMLElement): void {
  row.focus({ preventScroll: true });
  const box = scrollerOf(row);
  if (box === null || row.closest('header') !== null) return;
  const top = topOf(box);
  const bottom = box.getBoundingClientRect().bottom;
  const at = row.getBoundingClientRect();
  if (at.bottom > bottom) box.scrollTop += at.bottom - bottom;
  else if (at.top < top) box.scrollTop -= top - at.top;
}

function scrollHeadingUp(box: Element, heading: Element, top: number): void {
  const menu = heading.closest<HTMLElement>('.rumo-scope-menu');
  if (menu === null) return;
  menu.style.paddingBottom = '';
  const distance = heading.getBoundingClientRect().top - top;
  const room = box.scrollHeight - box.clientHeight - box.scrollTop;
  if (distance > room) menu.style.paddingBottom = `${Math.ceil(distance - room)}px`;
  box.scrollTop += distance;
}

function placeInSheet(row: HTMLElement, heading: Element | null): void {
  const box = scrollerOf(row);
  if (box === null || box.matches('[data-scope-column]')) return;
  const top = topOf(box);
  if (heading !== null) {
    scrollHeadingUp(box, heading, top);
    return;
  }
  const at = row.getBoundingClientRect();
  box.scrollTop += (at.top + at.bottom) / 2 - (top + box.getBoundingClientRect().bottom) / 2;
}

const headingOf = (box: Element, row: Element): Element | null =>
  box.contains(row) && box.previousElementSibling?.tagName !== 'H2'
    ? box
    : row.closest('[data-scope-column]');

export const currentRowOf = (box: Element): HTMLElement | null =>
  box.querySelector<HTMLElement>('[data-scope-item][aria-current="true"]') ??
  box.querySelector<HTMLElement>(ITEM_SELECTOR);

export function useFocusWhen<E extends HTMLElement>(
  wanted: boolean,
  ready: boolean,
  focus: { readonly opening: boolean; done(): void },
): RefObject<E | null> {
  const box = useRef<E>(null);
  const latest = useRef(focus);
  latest.current = focus;
  useEffect(() => {
    if (!wanted || !ready || box.current === null) return;
    const menu = box.current.closest('.rumo-scope-menu');
    const row =
      currentRowOf(box.current) ??
      menu?.querySelector<HTMLElement>('[data-scope-item][aria-current="true"]') ??
      menu?.querySelector<HTMLElement>(ITEM_SELECTOR) ??
      null;
    if (row !== null) {
      focusRow(row);
      placeInSheet(row, latest.current.opening ? null : headingOf(box.current, row));
    }
    latest.current.done();
  }, [wanted, ready]);
  return box;
}
