import type { Point } from './use-drag-target.js';

export const SCROLL_ZONE_PX = 48;
export const SCROLL_STEP_PX = 10;
export const HEAD_WAIT_MS = 350;

export interface Area {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export function visibleArea(scroller: Area, headerBottom: number, barTop: number | null): Area {
  return {
    left: scroller.left,
    right: scroller.right,
    top: Math.max(scroller.top, headerBottom, 0),
    bottom: Math.min(scroller.bottom, barTop ?? scroller.bottom),
  };
}

export interface Intent {
  readonly up: boolean;
  readonly down: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export const NO_INTENT: Intent = { up: false, down: false, left: false, right: false };

export function intentOf(intent: Intent, from: Point, to: Point): Intent {
  return {
    up: intent.up || to.y < from.y,
    down: intent.down || to.y > from.y,
    left: intent.left || to.x < from.x,
    right: intent.right || to.x > from.x,
  };
}

const depthInto = (distance: number): number =>
  Math.min(Math.max((SCROLL_ZONE_PX - distance) / SCROLL_ZONE_PX, 0), 1);

const stepOn = (at: number, start: number, end: number, back: boolean, on: boolean): number => {
  const backwards = back ? depthInto(at - start) : 0;
  const forwards = on ? depthInto(end - at) : 0;
  return Math.round((forwards - backwards) * SCROLL_STEP_PX);
};

export function edgeStep(point: Point, area: Area, intent: Intent): Point {
  return {
    x: stepOn(point.x, area.left, area.right, intent.left, intent.right),
    y: stepOn(point.y, area.top, area.bottom, intent.up, intent.down),
  };
}

export const headWaitOver = (since: number | null, now: number): boolean =>
  since === null || now - since >= HEAD_WAIT_MS;

// Stacked sections span the page's width, so a point in a side margin still names one by its height.
export function inSection(point: Point, sections: readonly Area[]): Point {
  const section = sections.find((one) => point.y >= one.top && point.y <= one.bottom);
  if (section === undefined || (point.x >= section.left && point.x <= section.right)) return point;
  return { x: (section.left + section.right) / 2, y: point.y };
}

// The drag library wraps the held card in an element of its own, so what contains it is skipped as well.
export const outsideHeldCard = (element: Element): boolean =>
  element.closest('[data-lifted]') === null && element.querySelector('[data-lifted]') === null;

// In List the header scrolls away with the page, and then limits nothing.
export const headerBottom = (): number =>
  Math.max(document.querySelector('.rumo-header')?.getBoundingClientRect().bottom ?? 0, 0);

export const bottomBarTop = (): number | null =>
  document.querySelector('.rumo-phone-nav')?.getBoundingClientRect().top ?? null;
