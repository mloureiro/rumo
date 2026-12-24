import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  NO_INTENT,
  edgeStep,
  headWaitOver,
  inSection,
  intentOf,
  visibleArea,
} from '../src/routes/moving/drag-geometry.js';
import { startEdgeScroll } from '../src/routes/moving/edge-scroll.js';
import { targetAt, type DragTarget } from '../src/routes/moving/use-drag-target.js';

const WINDOW = { top: 0, left: 0, right: 768, bottom: 900 };
const EVERY_WAY = { up: true, down: true, left: true, right: true };

const rect = (x: number, y: number, width: number, height: number): DOMRect =>
  new DOMRect(x, y, width, height);

const place = (element: Element, box: DOMRect): void => {
  element.getBoundingClientRect = () => box;
};

const add = (html: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  return host;
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('where a held card scrolls the board', () => {
  it.each([
    { bars: 'no header and no bar', header: 0, bar: null, top: 0, bottom: 900 },
    { bars: 'a header and the bottom bar', header: 52, bar: 836, top: 52, bottom: 836 },
    { bars: 'a header scrolled away', header: -40, bar: 836, top: 0, bottom: 836 },
  ])('[web-573] takes the visible area with $bars', ({ header, bar, top, bottom }) => {
    expect(visibleArea(WINDOW, header, bar)).toEqual({ top, bottom, left: 0, right: 768 });
  });

  const area = { top: 52, bottom: 836, left: 0, right: 768 };

  it.each([
    { at: 'the middle', x: 384, y: 400, step: { x: 0, y: 0 } },
    { at: 'just above the bar', x: 384, y: 830, step: { x: 0, y: 9 } },
    { at: 'where the zone begins', x: 384, y: 788, step: { x: 0, y: 0 } },
    { at: 'on the bar', x: 384, y: 880, step: { x: 0, y: 10 } },
    { at: 'under the header', x: 384, y: 60, step: { x: 0, y: -8 } },
    { at: 'the left edge', x: 6, y: 400, step: { x: -9, y: 0 } },
    { at: 'the right edge', x: 762, y: 400, step: { x: 9, y: 0 } },
  ])('[web-573] steps at $at', ({ x, y, step }) => {
    expect(edgeStep({ x, y }, area, EVERY_WAY)).toEqual(step);
  });

  it('[web-573] scrolls only towards where the card has been moved', () => {
    const held = { x: 384, y: 830 };

    expect(edgeStep(held, area, NO_INTENT)).toEqual({ x: 0, y: 0 });
    expect(edgeStep(held, area, intentOf(NO_INTENT, held, { x: 384, y: 831 }))).toEqual({
      x: 0,
      y: 9,
    });
  });

  it.each([
    { on: 'anything but a name', since: null, now: 1000, over: true },
    { on: 'a name for 349 ms', since: 1000, now: 1349, over: false },
    { on: 'a name for 350 ms', since: 1000, now: 1350, over: true },
  ])('[web-573] holding over $on', ({ since, now, over }) => {
    expect(headWaitOver(since, now)).toBe(over);
  });

  it('[web-573] waits over a column name before it scrolls the board away', () => {
    vi.useFakeTimers();
    const page = add('<main style="overflow: auto"><h2 class="rumo-col-head">Done</h2></main>');
    const main = page.querySelector('main')!;
    const name = page.querySelector('h2')!;
    place(main, rect(0, 52, 768, 784));
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [name],
    });
    const stop = startEdgeScroll(name, { x: 300, y: 200 }, () => true);
    main.scrollTop = 500;

    document.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 56 }));
    vi.advanceTimersByTime(336);
    expect(main.scrollTop).toBe(500);
    vi.advanceTimersByTime(64);

    expect(main.scrollTop).toBeLessThan(500);
    stop();
    Reflect.deleteProperty(document, 'elementsFromPoint');
  });
});

describe('what a held card is over', () => {
  const PREVIOUS: DragTarget = { box: 'done', index: 0, track: null, rail: false, rest: false };
  const board = (): void => {
    const page = add(
      '<section data-drop="todo"></section><nav class="rumo-phone-nav" aria-label="Main"></nav>',
    );
    place(page.querySelector('section')!, rect(17, 100, 341, 500));
    place(page.querySelector('nav')!, rect(0, 748, 375, 64));
  };

  it('[web-573] keeps the last target while the card is over the bottom bar', () => {
    board();

    expect(targetAt({ x: 180, y: 780 }, 'none', PREVIOUS)).toBe(PREVIOUS);
  });

  it.each([{ x: 12 }, { x: 362 }])(
    '[web-573] names the section by height alone in a phone margin, at x $x',
    ({ x }) => {
      board();

      expect(targetAt({ x, y: 300 }, 'none', null, true)?.box).toBe('todo');
      expect(targetAt({ x, y: 300 }, 'none', null, false)).toBeNull();
    },
  );

  describe('at the end of the scroll', () => {
    const under = (selector: string): void => {
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: () => [...document.querySelectorAll(selector)],
      });
    };

    afterEach(() => {
      Reflect.deleteProperty(document, 'elementsFromPoint');
    });

    const scrolledPage = (): void => {
      const page = add(
        '<section data-drop="done"></section><section data-drop="closed"></section>' +
          '<nav class="rumo-phone-nav"></nav>',
      );
      const [done, closed] = page.querySelectorAll('section');
      place(done!, rect(17, -300, 341, 700));
      place(closed!, rect(17, 412, 341, 200));
      place(page.querySelector('nav')!, rect(0, 700, 375, 60));
      under('body');
    };

    const scroller = (): void => {
      const page = add(
        '<main><div class="rumo-board-track" data-drop-default="done">' +
          '<section data-drop="done" data-drop-end="true"></section></div></main>' +
          '<nav class="rumo-phone-nav"></nav>',
      );
      place(page.querySelector('.rumo-board-track')!, rect(0, 52, 260, 560));
      place(page.querySelector('section')!, rect(0, 52, 260, 400));
      place(page.querySelector('nav')!, rect(0, 700, 768, 60));
      page.querySelector('main')!.style.overflow = 'auto';
      under('main');
    };

    const CLOSED: DragTarget = { ...PREVIOUS, box: 'closed' };
    const boards = [
      { scrolls: 'the page', board: scrolledPage, stacked: true, scroller: 'html' },
      { scrolls: 'the board', board: scroller, stacked: false, scroller: 'main' },
    ];
    const sized = (selector: string, scrollHeight: number, scrollTop: number): void => {
      const element = document.querySelector(selector)!;
      Object.defineProperties(element, {
        scrollHeight: { configurable: true, value: scrollHeight },
        clientHeight: { configurable: true, value: 700 },
        scrollTop: { configurable: true, value: scrollTop },
      });
    };

    afterEach(() => {
      for (const key of ['scrollHeight', 'clientHeight', 'scrollTop']) {
        Reflect.deleteProperty(document.documentElement, key);
      }
    });

    describe.each(boards)('when $scrolls scrolls', ({ board: draw, stacked, scroller: by }) => {
      it.each([
        { length: 'at its end', height: 1400, top: 700, kept: true },
        { length: 'not at its end', height: 1400, top: 300, kept: false },
        { length: 'too short to scroll', height: 700, top: 0, kept: false },
      ])(
        '[web-573] keeps Closed below the last box only on a board $length',
        ({ height, top, kept }) => {
          draw();
          sized(by, height, top);

          expect(targetAt({ x: 100, y: 660 }, 'none', CLOSED, stacked)).toBe(kept ? CLOSED : null);
        },
      );

      it.each([
        { length: 'that scrolls', height: 1400, box: CLOSED, kept: true },
        { length: 'too short to scroll', height: 700, box: CLOSED, kept: false },
        { length: 'too short to scroll', height: 700, box: PREVIOUS, kept: true },
      ])('[web-573] over the bar of a board $length, holding $box.box', ({ height, box, kept }) => {
        draw();
        sized(by, height, 0);

        expect(targetAt({ x: 100, y: 730 }, 'none', box, stacked)).toBe(kept ? box : null);
      });
    });
  });

  it('[web-573] leaves a point between sections without a target', () => {
    const section = { top: 100, bottom: 600, left: 17, right: 358 };

    expect(inSection({ x: 12, y: 650 }, [section])).toEqual({ x: 12, y: 650 });
  });
});
