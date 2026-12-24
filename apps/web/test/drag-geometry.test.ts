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
import { NO_AIM, aimAt, type Aim, type DragTarget } from '../src/routes/moving/use-drag-target.js';

const targetAt = (
  at: { readonly x: number; readonly y: number },
  lifted: string,
  previous: DragTarget | null,
  stacked = false,
): DragTarget | null => aimAt(at, lifted, { target: previous, kept: null }, stacked).target;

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

describe('a card held at the edge while the board scrolls to its end', () => {
  const BAR = 700;
  const END = BAR - 16;
  const boards = [
    { scrolls: 'the page', stacked: true },
    { scrolls: 'the board', stacked: false },
  ];
  let scroller: Element;
  let aim: Aim;
  let stop: () => void;

  const draw = (stacked: boolean, room: number, scrolls = true): void => {
    const page = add(
      `<main${stacked ? '' : ' style="overflow: auto"'}>` +
        '<section data-drop="done"></section><section data-drop="closed"></section></main>' +
        '<nav class="rumo-phone-nav"></nav>',
    );
    scroller = stacked ? document.documentElement : page.querySelector('main')!;
    if (!stacked) place(scroller, rect(0, 0, 768, 760));
    let top = 0;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: scrolls ? 1000 + room : 700 },
      clientHeight: { configurable: true, value: scrolls ? 1000 : 700 },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = Math.min(Math.max(value, 0), room);
        },
      },
    });
    const [done, closed] = page.querySelectorAll('section');
    const moving = (element: Element, from: number, height: number): void => {
      element.getBoundingClientRect = () => new DOMRect(17, from - top, 341, height);
    };
    moving(done!, END + room - 500, 300);
    moving(closed!, END + room - 188, 188);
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

  const look = (at: { x: number; y: number }, stacked: boolean, released = false): Aim => {
    aim = aimAt(at, 'none', aim, stacked, released);
    return aim;
  };

  const hold = (at: { x: number; y: number }, stacked: boolean): void => {
    aim = NO_AIM;
    stop = startEdgeScroll(document.querySelector('section'), { x: at.x, y: 300 }, () => true);
    document.dispatchEvent(new PointerEvent('pointermove', { clientX: at.x, clientY: at.y }));
    look(at, stacked);
  };

  const scrollFor = (ticks: number, at: { x: number; y: number }, stacked: boolean): void => {
    for (let tick = 0; tick < ticks; tick += 1) {
      vi.advanceTimersByTime(16);
      look(at, stacked);
    }
  };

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
    it.each([6, 12, 20])(
      '[web-573] ends on the last box from ten starts, held %i px above the bar',
      (above) => {
        const at = { x: 100, y: BAR - above };
        const ends = Array.from({ length: 10 }, (_, start) => {
          document.body.replaceChildren();
          draw(stacked, 200 + start * 7);
          scroller.scrollTop = 0;
          hold(at, stacked);
          scrollFor(80, at, stacked);
          stop();
          return [scroller.scrollTop, aim.target?.box];
        });

        expect(ends).toEqual(Array.from({ length: 10 }, (_, start) => [200 + start * 7, 'closed']));
      },
    );

    const at = { x: 100, y: BAR - 6 };
    const underNotAtEnd = (): void => {
      draw(stacked, 205);
      hold(at, stacked);
      for (let tick = 0; tick < 80 && aim.kept === null; tick += 1) scrollFor(1, at, stacked);
    };

    it('[web-573] shows nothing and writes nothing when let go before the end', () => {
      underNotAtEnd();

      expect(aim.target).toBeNull();
      expect(aim.kept?.box).toBe('closed');
      expect(look(at, stacked, true).target).toBeNull();
    });

    it('[web-573] brings back nothing at a release that was never shown', () => {
      underNotAtEnd();
      vi.advanceTimersByTime(320);

      expect(look(at, stacked, true).target).toBeNull();
    });

    it.each([
      { to: 'a gap', x: 100, y: 10 },
      { to: 'a side', x: 5, y: BAR - 200 },
    ])('[web-573] forgets the target once the card has gone to $to', (away) => {
      underNotAtEnd();
      look(away, false);
      expect(aim).toEqual(NO_AIM);
      vi.advanceTimersByTime(320);

      expect(look(at, stacked).target).toBeNull();
    });

    it.each([
      { length: 'a short', scrolls: false, box: null },
      { length: 'a scrolling', scrolls: true, box: 'closed' },
    ])('[web-573] with Closed last on $length board', ({ scrolls, box }) => {
      draw(stacked, scrolls ? 205 : 0, scrolls);
      scroller.scrollTop = 100;
      const over = { x: 100, y: 620 };
      hold(over, stacked);
      expect(aim.target?.box).toBe('closed');

      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: at.y }));
      look(at, stacked);
      scrollFor(80, at, stacked);

      expect(aim.target?.box ?? null).toBe(box);
    });
  });
});
