import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    const page = add(
      '<main style="overflow: auto"><h2 class="rumo-col-head">Done</h2></main>' +
        '<div class="overlay"><div class="rumo-lifted" data-lifted="true"></div></div>',
    );
    const main = page.querySelector('main')!;
    const name = page.querySelector('h2')!;
    place(main, rect(0, 52, 768, 784));
    // The drag library wraps the held card in a box of its own, which is under the pointer too.
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [...page.querySelectorAll('.rumo-lifted, .overlay'), name],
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

describe('the space for a card in an empty box', () => {
  const sheet = (path: string): string => readFileSync(join(process.cwd(), 'src', path), 'utf8');
  const declared = (css: string, selector: string, property: string): string | undefined =>
    css
      .split('}')
      .find((rule) =>
        rule
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .trim()
          .startsWith(selector),
      )
      ?.match(new RegExp(`\\s${property}: ([^;]+);`))?.[1];

  it.each([
    {
      box: 'a box that says it is empty',
      empty: ['.rumo-empty-box {', 'min-height'],
      space: ".rumo-col[data-empty='true'] .rumo-col-body",
    },
    {
      box: 'a box with a plus',
      empty: ['.rumo-empty-box-add {', 'height'],
      space: ".rumo-col[data-empty='true']:is",
    },
  ])('[web-573] is no shorter than $box', ({ empty, space }) => {
    const [selector, property] = empty;
    const replaced = declared(sheet('routes/board/board.css'), selector!, property!);

    expect(replaced).toMatch(/px$/);
    expect(declared(sheet('routes/moving/moving.css'), space, 'min-height')).toBe(replaced);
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
      place(page.querySelector('main')!, rect(0, 0, 768, 760));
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
        { length: 'too short to scroll', height: 700, top: 0, kept: false },
      ])(
        '[web-573] keeps Closed below the last box only on a board $length',
        ({ height, top, kept }) => {
          draw();
          sized(by, height, top);

          expect(targetAt({ x: 100, y: 660 }, 'none', CLOSED, stacked)).toBe(kept ? CLOSED : null);
        },
      );

      it('[web-573] keeps nothing under the window while the board has further to go', () => {
        draw();
        document.querySelector('.rumo-phone-nav')!.remove();
        sized(by, 1400, 0);
        const last = [...document.querySelectorAll('[data-drop], .rumo-board-track')].at(-1)!;
        place(last, rect(0, 412, 341, 600));

        expect(targetAt({ x: 100, y: 1100 }, 'none', CLOSED, stacked)).toBeNull();
      });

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

describe('a card held at the edge while the board scrolls to its end', () => {
  const BAR = 700;
  const END = BAR - 16;
  const boards = [
    { scrolls: 'the page', stacked: true },
    { scrolls: 'the board', stacked: false },
  ];
  let scroller: Element;
  let target: DragTarget | null;
  let stop = (): void => undefined;

  const draw = (stacked: boolean, room: number, grows = 0): void => {
    const page = add(
      `<main${stacked ? '' : ' style="overflow: auto"'}>` +
        '<section data-drop="done"></section><section data-drop="closed"></section></main>' +
        '<nav class="rumo-phone-nav"></nav>',
    );
    scroller = stacked ? document.documentElement : page.querySelector('main')!;
    if (!stacked) place(scroller, rect(0, 0, 768, 760));
    target = null;
    let top = 0;
    const extra = (): number => (target === null ? 0 : grows);
    const scrolled = (): number => (top = Math.min(top, room + extra()));
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, get: () => 1000 + room + extra() },
      clientHeight: { configurable: true, value: 1000 },
      scrollTop: {
        configurable: true,
        get: scrolled,
        set: (value: number) => {
          top = Math.max(value, 0);
          scrolled();
        },
      },
    });
    const [done, closed] = page.querySelectorAll('section');
    const moving = (element: Element, from: number, height: () => number): void => {
      element.getBoundingClientRect = () => new DOMRect(17, from - scrolled(), 341, height());
    };
    moving(done!, END + room - 500, () => 300);
    moving(closed!, END + room - 188, () => 188 + extra());
    place(page.querySelector('nav')!, rect(0, BAR, 768, 60));
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: (x: number, y: number) =>
        [...page.querySelectorAll('section')].filter((section) => {
          const box = section.getBoundingClientRect();
          return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
        }),
    });
  };

  const look = (at: { x: number; y: number }, stacked: boolean): DragTarget | null => {
    target = targetAt(at, 'none', target, stacked);
    return target;
  };

  const hold = (at: { x: number; y: number }, stacked: boolean): void => {
    stop = startEdgeScroll(document.querySelector('section'), { x: at.x, y: 300 }, () => true);
    document.dispatchEvent(new PointerEvent('pointermove', { clientX: at.x, clientY: at.y }));
    look(at, stacked);
  };

  const framesOf = (count: number, at: { x: number; y: number }, stacked: boolean) =>
    Array.from({ length: count }, () => {
      vi.advanceTimersByTime(16);
      return look(at, stacked)?.box ?? null;
    });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    stop();
    Reflect.deleteProperty(document, 'elementsFromPoint');
    for (const key of ['scrollHeight', 'clientHeight', 'scrollTop']) {
      Reflect.deleteProperty(document.documentElement, key);
    }
  });

  describe.each(boards)('when $scrolls scrolls', ({ stacked }) => {
    it.each([1, 6, 12, 20])(
      '[web-573] ends on the last box from ten starts, held %i px above the bar',
      (above) => {
        const at = { x: 100, y: BAR - above };
        const ends = Array.from({ length: 10 }, (_, start) => {
          document.body.replaceChildren();
          draw(stacked, 200 + start * 7);
          hold(at, stacked);
          framesOf(80, at, stacked);
          stop();
          return [scroller.scrollTop, target?.box];
        });

        expect(ends).toEqual(Array.from({ length: 10 }, (_, start) => [200 + start * 7, 'closed']));
      },
    );

    it.each([1, 6, 12, 20])(
      '[web-573] settles on a board a card taller while it has a target, held %i px above the bar',
      (above) => {
        const at = { x: 100, y: BAR - above };
        const settled = Array.from({ length: 10 }, (_, start) => {
          document.body.replaceChildren();
          draw(stacked, 200 + start * 7, 88);
          hold(at, stacked);
          const last = framesOf(1000, at, stacked).slice(500);
          stop();
          return [...new Set(last)];
        });

        expect(settled).toEqual(Array.from({ length: 10 }, () => ['closed']));
      },
    );

    it.each([
      { to: 'a gap', x: 100, y: 10 },
      { to: 'a side', x: 5, y: BAR - 200 },
    ])('[web-573] has nothing under the last box after $to', (away) => {
      draw(stacked, 205);
      scroller.scrollTop = 205;
      const at = { x: 100, y: BAR - 6 };
      target = { box: 'closed', index: 0, track: null, rail: false, rest: false };

      expect(look(away, false)).toBeNull();
      expect(look(at, stacked)).toBeNull();
    });

    it.each([
      { length: 'a short', room: 0, box: null },
      { length: 'a scrolling', room: 205, box: 'closed' },
    ])('[web-573] with Closed last on $length board', ({ room, box }) => {
      draw(stacked, room);
      scroller.scrollTop = 100;
      const over = { x: 100, y: 620 };
      hold(over, stacked);
      expect(target?.box).toBe('closed');

      const at = { x: 100, y: BAR - 6 };
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: at.x, clientY: at.y }));
      framesOf(80, at, stacked);

      expect(target?.box ?? null).toBe(box);
    });
  });
});
