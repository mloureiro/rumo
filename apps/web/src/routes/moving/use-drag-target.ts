import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { usePhone } from '../../components/layout-tier.js';
import { bottomBarTop, inSection } from './drag-geometry.js';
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
  return under.filter(
    (element) =>
      element.closest('[data-lifted]') === null && element.querySelector('[data-lifted]') === null,
  );
};

const dropRects = (selector: string): DOMRect[] =>
  [...document.querySelectorAll(selector)]
    .filter((element) => element.closest('[data-lifted]') === null)
    .map((element) => element.getBoundingClientRect());

const underEverything = ({ x, y }: Point, stacked: boolean): boolean => {
  const areas = dropRects('[data-drop], .rumo-board-track');
  return (
    areas.length > 0 &&
    areas.every((area) => y > area.bottom) &&
    (stacked || areas.some((area) => x >= area.left && x <= area.right))
  );
};

const boardReach = () => reachOf(document.querySelector('[data-drop]'));

export interface Aim {
  readonly target: DragTarget | null;
  readonly kept: DragTarget | null;
}

export const NO_AIM: Aim = { target: null, kept: null };

const shownAim = (target: DragTarget | null): Aim => ({ target, kept: null });

// The edge scroll takes a held card past the last box a little before the board ends.
function aimUnder(before: Aim, released: boolean): Aim {
  const { scrolls, atEnd } = boardReach();
  const held = before.target ?? before.kept;
  if (!scrolls) return NO_AIM;
  if (!atEnd) return { target: null, kept: held };
  // A release brings back nothing that was not on screen.
  return shownAim(released ? before.target : held);
}

export function aimAt(
  at: Point,
  lifted: string,
  before: Aim,
  stacked = false,
  released = false,
): Aim {
  const bar = bottomBarTop();
  if (bar !== null && at.y >= bar) {
    if (before.kept !== null) return aimUnder(before, released);
    // A board with nothing to scroll has no reason to be held over the bar, and Closed there ends a task.
    return before.target?.box === 'closed' && !boardReach().scrolls
      ? NO_AIM
      : shownAim(before.target);
  }
  const point = stacked ? inSection(at, dropRects('[data-drop]')) : at;
  const stack = stackAt(point);
  if (stack[0]?.closest('.rumo-drop-place')) return shownAim(before.target);
  const track = stack[0]?.closest<HTMLElement>('.rumo-board-track') ?? null;
  const within = track === null ? stack : stack.filter((element) => track.contains(element));
  const found = within
    .map((element) => element.closest<HTMLElement>('[data-drop]'))
    .find((element) => element !== null);
  const box = (found?.dataset['drop'] ?? track?.dataset['dropDefault']) as MoveBox | undefined;
  if (box === undefined) {
    return underEverything(point, stacked) ? aimUnder(before, released) : NO_AIM;
  }
  const end = found === undefined || found === null || found.dataset['dropEnd'] !== undefined;
  const cards = [...(found?.querySelectorAll<HTMLElement>('[data-card]') ?? [])].filter(
    (card) => card.dataset['card'] !== lifted,
  );
  const above = cards.filter((card) => {
    const bounds = card.getBoundingClientRect();
    return bounds.top - translationOf(card) + bounds.height / 2 <= point.y;
  });
  return shownAim({
    box,
    index: end ? null : above.length,
    track: track?.dataset['widthKey'] ?? null,
    rail: found?.classList.contains('rumo-rail') === true,
    rest: found?.classList.contains('rumo-track-rest') === true,
  });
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
  const aim = useRef<Aim>(NO_AIM);
  const active = useRef<string | null>(null);
  const phone = usePhone();

  const look = useCallback(
    (released: boolean): void => {
      if (active.current === null || point.current === null) return;
      const before = aim.current;
      aim.current = aimAt(point.current, active.current, before, phone, released);
      const next = aim.current.target;
      if (!released && same(next, before.target)) return;
      if (!released) {
        setTarget(next);
        return;
      }
      // Rendering the start moves the page, and a later look would replace what was under the release.
      active.current = null;
      flushSync(() => setTarget(next));
    },
    [phone],
  );

  useEffect(() => {
    const at = (event: PointerEvent): void => {
      point.current = { x: event.clientX, y: event.clientY };
    };
    const follow = (event: PointerEvent): void => {
      at(event);
      look(false);
    };
    // A release can be queued behind a move React has not rendered: this renders it before the drag
    // library's own listener ends the drag.
    const release = (event: PointerEvent): void => {
      at(event);
      look(true);
    };
    const settle = (): void => look(false);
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
  }, [look]);

  useEffect(() => {
    if (lifted !== null) look(false);
  }, [lifted, look]);

  const start = useCallback((uid: string, from: Point | null): void => {
    active.current = uid;
    point.current = from;
    aim.current = NO_AIM;
    setTarget(null);
    setLifted(uid);
  }, []);

  const stop = useCallback((): void => {
    active.current = null;
    aim.current = NO_AIM;
    setTarget(null);
    setLifted(null);
  }, []);

  const refresh = useCallback((): void => look(false), [look]);

  return { target, start, stop, refresh };
}
