import { MantineProvider } from '@mantine/core';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider, Toasts, createToastHub, useFailure } from '../src/components/index.js';
import {
  chooseSlot,
  chooseSlotOverPanel,
  type Box,
  type Slot,
} from '../src/components/toast-slot.js';
import { BRIEF_TOAST_MS as BRIEF_MS } from '../src/components/toasts.js';

import { media } from './setup.js';

const mount = () => {
  const hub = createToastHub();
  render(
    createElement(
      MantineProvider,
      { env: 'test' },
      createElement(ToastProvider, { hub, children: createElement(Toasts) }),
    ),
  );
  const user = userEvent.setup();
  return { hub, user };
};

const elapse = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('toasts', () => {
  it('[web-235] a brief toast is a danger notice and is gone 6 seconds after it shows', async () => {
    const { hub } = mount();
    act(() => hub.push('The task was not saved.', 'brief'));
    const toast = screen.getByRole('alert');
    expect(toast).toHaveTextContent('The task was not saved.');
    expect(toast).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();

    await elapse(BRIEF_MS - 1000);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await elapse(1000);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-235] a toast that reports something done is the success notice, announced politely, and leaves like a brief one', async () => {
    const { hub } = mount();
    act(() => hub.push('Removed Work.', 'brief', 'ok'));
    expect(screen.queryByRole('alert')).toBeNull();
    const toast = screen.getByRole('status');
    expect(toast).toHaveTextContent('Removed Work.');
    expect(toast).toHaveAttribute('data-tone', 'ok');

    await elapse(BRIEF_MS);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('[web-235] a brief toast waits while the pointer is over it or focus is on Dismiss, then leaves 6 seconds after both are gone', async () => {
    const { hub, user } = mount();
    act(() => hub.push('The task was not saved.', 'brief'));
    await user.hover(screen.getByRole('alert'));
    await elapse(BRIEF_MS * 2);
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => screen.getByRole('button', { name: 'Dismiss' }).focus());
    await user.unhover(screen.getByRole('alert'));
    await elapse(BRIEF_MS * 2);
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => screen.getByRole('button', { name: 'Dismiss' }).blur());
    await elapse(BRIEF_MS - 1000);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await elapse(1000);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-235] a lasting toast is still there after 6 seconds and leaves on Dismiss', async () => {
    const { hub, user } = mount();
    act(() => hub.push('The icon was not remembered.', 'lasting'));
    await elapse(BRIEF_MS * 3);
    expect(screen.getByRole('alert')).toHaveTextContent('The icon was not remembered.');
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-235] a newer toast replaces a brief one and keeps a lasting one', async () => {
    const { hub } = mount();
    act(() => hub.push('first brief', 'brief'));
    act(() => hub.push('second brief', 'brief'));
    expect(screen.getAllByRole('alert').map((toast) => toast.textContent)).toEqual([
      expect.stringContaining('second brief'),
    ]);

    act(() => hub.push('stays', 'lasting'));
    act(() => hub.push('third brief', 'brief'));
    expect(screen.getAllByRole('alert').map((toast) => toast.textContent)).toEqual([
      expect.stringContaining('stays'),
      expect.stringContaining('third brief'),
    ]);

    act(() => hub.push('another lasting', 'lasting'));
    expect(screen.getAllByRole('alert').map((toast) => toast.textContent)).toEqual([
      expect.stringContaining('stays'),
      expect.stringContaining('another lasting'),
    ]);
  });

  it('[web-235] a reported failure holds its sentence for the place and raises the same sentence as a brief toast, and clearing leaves the toast', () => {
    const hub = createToastHub();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ToastProvider, { hub, children });
    const { result } = renderHook(() => useFailure<string>(), { wrapper });

    act(() =>
      result.current.report('Pause could not be sent. The server refused the request.', 'feed-1'),
    );
    expect(result.current.failure).toEqual({
      key: 'feed-1',
      sentence: 'Pause could not be sent. The server refused the request.',
    });
    expect(hub.snapshot()).toEqual([
      expect.objectContaining({
        message: 'Pause could not be sent. The server refused the request.',
        life: 'brief',
      }),
    ]);

    act(() => result.current.clear());
    expect(result.current.failure).toBeNull();
    expect(hub.snapshot()).toHaveLength(1);
  });

  it('[web-376] below 75em a brief toast writes the slot it took on the stack, and the slot is gone with the toast', () => {
    media.width = 375;
    const { hub } = mount();
    const stack = () => document.querySelector('.rumo-toasts');
    expect(stack()).not.toHaveAttribute('data-slot');

    act(() => hub.push('The task was not saved.', 'brief'));
    expect(stack()).toHaveAttribute('data-slot', 'top');

    act(() => hub.dismiss(hub.snapshot()[0]?.id ?? 0));
    expect(stack()).not.toHaveAttribute('data-slot');
  });

  it('[web-376] from 75em the stack carries no slot, and a lasting toast takes none', () => {
    const { hub } = mount();
    act(() => hub.push('The task was not saved.', 'brief'));
    expect(document.querySelector('.rumo-toasts')).not.toHaveAttribute('data-slot');

    media.width = 375;
    act(() => hub.push('The icon was not remembered.', 'lasting'));
    expect(document.querySelector('.rumo-toasts')).not.toHaveAttribute('data-slot');
  });

  const rect = (top: number, height: number): DOMRect => new DOMRect(0, top, 400, height);
  const beside = (markup: string): void => {
    document.body.insertAdjacentHTML('beforeend', markup);
  };

  it('[web-614] over a List panel keeps off a line that says the same, outside the red line', () => {
    media.width = 375;
    vi.spyOn(window.Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.matches('.said')) return rect(100, 40);
      if (this.matches('.rumo-toasts'))
        return this.getAttribute('data-slot') === 'bottom' ? rect(650, 80) : rect(70, 80);
      return rect(0, 0);
    });
    beside('<div class="rumo-list-answer"></div><p class="said">The task was not saved.</p>');
    const { hub } = mount();

    act(() => hub.push('The task was not saved.', 'brief'));

    expect(document.querySelector('.rumo-toasts')).toHaveAttribute('data-slot', 'bottom');
    document.querySelector('.rumo-list-answer')?.remove();
    document.querySelector('.said')?.remove();
  });

  it('[web-614] leaves the toast alone while a dialog is open over a List panel', () => {
    beside('<div class="rumo-list-answer"></div><div role="dialog" aria-modal="true"></div>');
    const { hub } = mount();

    act(() => hub.push('The task was not saved.', 'brief'));

    expect(document.querySelector('.rumo-toasts')).not.toHaveAttribute('data-slot');
    document.querySelector('.rumo-list-answer')?.remove();
    document.querySelector('[role="dialog"]')?.remove();
  });

  it('[web-235] a noted failure holds its sentence for the place and raises no toast', () => {
    const hub = createToastHub();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ToastProvider, { hub, children });
    const { result } = renderHook(() => useFailure<string>(), { wrapper });

    act(() => result.current.note('Wrong passphrase.', 'passphrase'));
    expect(result.current.failure).toEqual({ key: 'passphrase', sentence: 'Wrong passphrase.' });
    expect(hub.snapshot()).toEqual([]);
  });
});

const column = (top: number, bottom: number): Box => ({ left: 16, top, right: 359, bottom });
const TOP_SLOT = column(77, 161.9);
const BOTTOM_SLOT = column(647.1, 732);
const SLOTS = { top: TOP_SLOT, bottom: BOTTOM_SLOT };
const DISTANCE = 60;

interface Case {
  readonly name: string;
  readonly defaultSlot: Slot;
  readonly lines: readonly Box[];
  readonly otherFree?: boolean;
  readonly answer: Slot;
}

const cases: readonly Case[] = [
  {
    name: 'Add passkey sheet: the line is under the top slot',
    defaultSlot: 'top',
    lines: [column(163, 248)],
    answer: 'bottom',
  },
  {
    name: 'Epic line rename: the line is under the top slot',
    defaultSlot: 'top',
    lines: [column(169, 211)],
    answer: 'bottom',
  },
  {
    name: 'Backlog, last row: the line is under the bottom slot',
    defaultSlot: 'bottom',
    lines: [column(727, 769)],
    answer: 'top',
  },
  {
    name: 'Backlog, a row higher up: the bottom slot is clear',
    defaultSlot: 'bottom',
    lines: [column(285, 327)],
    answer: 'bottom',
  },
  {
    name: 'New task on a phone: the line is above Create task, clear of the top slot',
    defaultSlot: 'top',
    lines: [column(600, 640)],
    answer: 'top',
  },
  {
    name: 'confirmation bottom sheet: the line is far below the top slot',
    defaultSlot: 'top',
    lines: [column(670, 736)],
    answer: 'top',
  },
  {
    name: "the board's move failure: the line is at the top of the page",
    defaultSlot: 'bottom',
    lines: [column(100, 142)],
    answer: 'bottom',
  },
  { name: 'no line found', defaultSlot: 'top', lines: [], answer: 'top' },
  {
    name: 'the other slot is not free',
    defaultSlot: 'top',
    lines: [column(163, 248)],
    otherFree: false,
    answer: 'top',
  },
  {
    name: 'both slots are too close to the line',
    defaultSlot: 'top',
    lines: [column(163, 700)],
    answer: 'top',
  },
  {
    name: 'two lines with the same sentence: the one that is far does not hide the near one',
    defaultSlot: 'top',
    lines: [column(300, 340), column(163, 248)],
    answer: 'bottom',
  },
  {
    name: 'two lines with the same sentence: one near each slot',
    defaultSlot: 'top',
    lines: [column(163, 248), column(640, 700)],
    answer: 'top',
  },
  {
    name: 'a line beside the toast, not under it',
    defaultSlot: 'top',
    lines: [{ left: 400, top: 100, right: 700, bottom: 140 }],
    answer: 'top',
  },
];

describe('chooseSlotOverPanel', () => {
  const boxes: Record<Slot, Box> = {
    top: { left: 0, top: 70, right: 400, bottom: 150 },
    bottom: { left: 0, top: 650, right: 400, bottom: 730 },
  };
  const at = (top: number): Box => ({ left: 0, top, right: 400, bottom: top + 45 });

  it.each([
    ['takes the top, however near the red line is', 'bottom', [at(160)], [at(700)], 'top'],
    ['takes the bottom when the top is on the red line', 'top', [at(100)], [at(300)], 'bottom'],
    [
      'goes under the red line when the bar has the bottom',
      'top',
      [at(100)],
      [at(700)],
      'under-error',
    ],
    ['keeps the usual place with no red line', 'bottom', [], [at(300)], 'bottom'],
    ['leaves the bar the bottom with no red line', 'bottom', [], [at(700)], 'top'],
  ] as const)('[web-608] %s', (_name, defaultSlot, errors, bar, answer) => {
    expect(chooseSlotOverPanel({ defaultSlot, boxes, errors, bar })).toBe(answer);
  });
});

describe('chooseSlot', () => {
  it.each(cases)('[web-376] $name', ({ defaultSlot, lines, otherFree, answer }) => {
    expect(
      chooseSlot({
        defaultSlot,
        boxes: SLOTS,
        lines,
        otherFree: otherFree ?? true,
        distance: DISTANCE,
      }),
    ).toBe(answer);
  });
});
