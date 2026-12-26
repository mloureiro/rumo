import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { usePhone } from '../../components/layout-tier.js';
import { bottomBarTop, inSection, outsideHeldCard } from './drag-geometry.js';
import type { MoveBox } from './drag-plan.js';
import { reachOf } from './edge-scroll.js';
import { translationOf } from './use-make-room.js';

export interface DragTarget {
  readonly box: MoveBox;
  readonly index: number | null;
  readonly track: string | null;
  readonly rail: boolean;
  readonly rest: boolean;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

const contains = (element: Element, { x, y }: Point): boolean => {
  const box = element.getBoundingClientRect();
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
};

const stackAt = (point: Point): Element[] => {
  const hit = (document as Partial<Pick<Document, 'elementsFromPoint'>>).elementsFromPoint;
  const under =
    hit === undefined
      ? [...document.querySelectorAll('[data-drop]')].filter((element) => contains(element, point))
      : hit.call(document, point.x, point.y);
  return under.filter(outsideHeldCard);
};

const dropRects = (selector: string): DOMRect[] =>
  [...document.querySelectorAll(selector)]
    .filter((element) => element.closest('[data-lifted]') === null)
    .map((element) => element.getBoundingClientRect());

const boardReach = () => reachOf(document.querySelector('[data-drop]'));

// The last box can be passed only within the end padding, so a board that shows its end has reached it:
// asking for the very last pixel would drop the target while its own space still holds the board longer.
const underTheEnd = ({ x, y }: Point, stacked: boolean): boolean => {
  const areas = dropRects('[data-drop], .rumo-board-track');
  if (areas.length === 0 || !(stacked || areas.some((area) => x >= area.left && x <= area.right))) {
    return false;
  }
  const last = Math.max(...areas.map((area) => area.bottom));
  const { scrolls, bottom } = boardReach();
  return y > last && scrolls && last <= bottom;
};

export function targetAt(
  at: Point,
  lifted: string,
  previous: DragTarget | null,
  stacked = false,
): DragTarget | null {
  const bar = bottomBarTop();
  const aboveBar = bar === null || at.y < bar ? at : { x: at.x, y: bar - 1 };
  const point = stacked ? inSection(aboveBar, dropRects('[data-drop]')) : aboveBar;
  const stack = stackAt(point);
  if (stack[0]?.closest('.rumo-drop-place')) return previous;
  const track = stack[0]?.closest<HTMLElement>('.rumo-board-track') ?? null;
  const within = track === null ? stack : stack.filter((element) => track.contains(element));
  const found = within
    .map((element) => element.closest<HTMLElement>('[data-drop]'))
    .find((element) => element !== null);
  const box = (found?.dataset['drop'] ?? track?.dataset['dropDefault']) as MoveBox | undefined;
  if (box === undefined) return underTheEnd(point, stacked) ? previous : null;
  const end = found === undefined || found === null || found.dataset['dropEnd'] !== undefined;
  const cards = [...(found?.querySelectorAll<HTMLElement>('[data-card]') ?? [])].filter(
    (card) => card.dataset['card'] !== lifted,
  );
  const above = cards.filter((card) => {
    const bounds = card.getBoundingClientRect();
    return bounds.top - translationOf(card) + bounds.height / 2 <= point.y;
  });
  return {
    box,
    index: end ? null : above.length,
    track: track?.dataset['widthKey'] ?? null,
    rail: found?.classList.contains('rumo-rail') === true,
    rest: found?.classList.contains('rumo-track-rest') === true,
  };
}

const same = (left: DragTarget | null, right: DragTarget | null): boolean =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.box === right.box &&
    left.index === right.index &&
    left.track === right.track &&
    left.rail === right.rail &&
    left.rest === right.rest);

export interface DragTracking {
  readonly target: DragTarget | null;
  start(lifted: string, point: Point | null): void;
  stop(): void;
  refresh(): void;
}

export function useDragTarget(): DragTracking {
  const [lifted, setLifted] = useState<string | null>(null);
  const [target, setTarget] = useState<DragTarget | null>(null);
  const point = useRef<Point | null>(null);
  // Undefined until the first look of a drag, which is not the same as a look that found nothing.
  const shown = useRef<DragTarget | null | undefined>(undefined);
  const active = useRef<string | null>(null);
  const phone = usePhone();

  const found = useCallback((): DragTarget | null => {
    if (active.current === null || point.current === null) return null;
    return targetAt(point.current, active.current, shown.current ?? null, phone);
  }, [phone]);

  const look = useCallback((): void => {
    if (active.current === null || point.current === null) return;
    const next = found();
    const changed = shown.current === undefined || !same(next, shown.current);
    shown.current = next;
    if (changed) setTarget(next);
  }, [found]);

  useEffect(() => {
    const at = (event: PointerEvent): void => {
      point.current = { x: event.clientX, y: event.clientY };
    };
    const follow = (event: PointerEvent): void => {
      at(event);
      look();
    };
    // The drop does what the label says, so a still pointer is not looked under again: the page may have
    // shifted below it. A release can be queued behind a move React has not rendered, so this renders it
    // before the drag library's own listener ends the drag.
    const release = (event: PointerEvent): void => {
      if (active.current === null) return;
      const last = point.current;
      at(event);
      const still = last !== null && last.x === event.clientX && last.y === event.clientY;
      const next = still && shown.current !== undefined ? shown.current : found();
      shown.current = next;
      // Rendering the start moves the page, and a later look would replace what was under the release.
      active.current = null;
      flushSync(() => setTarget(next));
    };
    const settle = (): void => look();
    document.addEventListener('pointermove', follow, true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('scroll', settle, true);
    document.addEventListener('transitionend', settle, true);
    return () => {
      document.removeEventListener('pointermove', follow, true);
      document.removeEventListener('pointerup', release, true);
      document.removeEventListener('scroll', settle, true);
      document.removeEventListener('transitionend', settle, true);
    };
  }, [look, found]);

  useEffect(() => {
    if (lifted !== null) look();
  }, [lifted, look]);

  const start = useCallback((uid: string, from: Point | null): void => {
    active.current = uid;
    point.current = from;
    shown.current = undefined;
    setTarget(null);
    setLifted(uid);
  }, []);

  const stop = useCallback((): void => {
    active.current = null;
    shown.current = undefined;
    setTarget(null);
    setLifted(null);
  }, []);

  return { target, start, stop, refresh: look };
}
