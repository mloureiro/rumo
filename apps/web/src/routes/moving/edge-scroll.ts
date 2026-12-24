import {
  NO_INTENT,
  bottomBarTop,
  edgeStep,
  headWaitOver,
  headerBottom,
  intentOf,
  visibleArea,
  type Area,
  type Intent,
} from './drag-geometry.js';
import type { Point } from './use-drag-target.js';

const FRAME_MS = 16;

const scrolls = (element: Element): boolean => {
  const { overflowX, overflowY } = getComputedStyle(element);
  return [overflowX, overflowY].some((value) => value === 'auto' || value === 'scroll');
};

const scrollerOf = (from: Element | null): Element => {
  for (let element = from?.parentElement ?? null; element !== null;) {
    if (element !== document.body && element !== document.documentElement && scrolls(element)) {
      return element;
    }
    element = element.parentElement;
  }
  return document.scrollingElement ?? document.documentElement;
};

export interface Reach {
  readonly scrolls: boolean;
  readonly atEnd: boolean;
}

export function reachOf(from: Element | null): Reach {
  const { scrollHeight, clientHeight, scrollTop } = scrollerOf(from);
  const room = scrollHeight - clientHeight;
  return { scrolls: room >= 1, atEnd: room >= 1 && scrollTop >= room - 1 };
}

const areaOf = (scroller: Element): Area =>
  scroller === (document.scrollingElement ?? document.documentElement)
    ? { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight }
    : scroller.getBoundingClientRect();

const columnNameAt = ({ x, y }: Point): Element | null => {
  const hit = (document as Partial<Pick<Document, 'elementsFromPoint'>>).elementsFromPoint;
  const under = hit?.call(document, x, y) ?? [];
  const top = under.find((element) => element.closest('[data-lifted]') === null);
  return top?.closest('.rumo-col-head') ?? null;
};

export function startEdgeScroll(
  from: EventTarget | null,
  origin: Point | null,
  allowed: () => boolean,
): () => void {
  const scroller = scrollerOf(from instanceof Element ? from : null);
  let point = origin;
  let intent: Intent = NO_INTENT;
  let name: Element | null = null;
  let since: number | null = null;
  const follow = (event: PointerEvent): void => {
    const next = { x: event.clientX, y: event.clientY };
    if (point !== null) intent = intentOf(intent, point, next);
    point = next;
  };
  const tick = (): void => {
    if (point === null || !allowed()) return;
    const step = edgeStep(
      point,
      visibleArea(areaOf(scroller), headerBottom(), bottomBarTop()),
      intent,
    );
    const under = columnNameAt(point);
    if (under !== name) {
      name = under;
      since = under === null ? null : Date.now();
    }
    if ((step.x === 0 && step.y === 0) || !headWaitOver(since, Date.now())) return;
    scroller.scrollLeft += step.x;
    scroller.scrollTop += step.y;
  };
  document.addEventListener('pointermove', follow, true);
  const timer = setInterval(tick, FRAME_MS);
  return () => {
    clearInterval(timer);
    document.removeEventListener('pointermove', follow, true);
  };
}
