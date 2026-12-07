import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CloseReason, MenuBackend } from '../src/native/menu/backend.js';
import { mountMenu } from '../src/native/menu/page.js';
import type { LayoutView, PageKind, PaneView, TabView } from '../src/native/shared/layout.js';

const tab = (id: number, label: string, kind: PageKind): TabView => ({
  id,
  label,
  home: kind === 'board',
  kind,
  attention: false,
});

const view = (kinds: PageKind[], full = false): LayoutView => ({
  panes: [
    {
      selected: 0,
      tabs: [tab(0, 'Board', 'board'), ...kinds.map((kind, id) => tab(id + 1, kind, kind))],
    },
  ],
  focused: 0,
  split: [],
  full,
});

interface Fake {
  readonly backend: MenuBackend;
  readonly calls: string[];
  changed(): void;
}

function fakeBackend(layout: LayoutView, pane = 0): Fake {
  const calls: string[] = [];
  let layoutHandler: (() => void) | undefined;
  return {
    calls,
    changed: () => layoutHandler?.(),
    backend: {
      context: async () => ({ pane, layout }),
      ready: async () => void calls.push('ready'),
      close: async (reason: CloseReason) => void calls.push(`close ${reason}`),
      focusPane: async (target) => void calls.push(`focus pane ${target}`),
      open: async (kind) => void calls.push(`open ${kind}`),
      newTask: async () => void calls.push('new task'),
      onLayout: async (handler) => {
        layoutHandler = handler;
      },
    },
  };
}

let root: HTMLElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  root.remove();
  document.body.replaceChildren();
});

async function mounted(layout: LayoutView, pane = 0): Promise<Fake> {
  const fake = fakeBackend(layout, pane);
  await mountMenu(root, fake.backend);
  return fake;
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
};

const menu = (): HTMLElement | null => root.querySelector('[role="menu"]');
const items = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const labels = (): (string | null)[] => items().map((item) => item.textContent);

const press = (target: Element, key: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

describe('open menu page', () => {
  it('lists only the pages with no tab, then New task, and never Board', async () => {
    const { calls } = await mounted(view(['backlog', 'settings']));
    expect(menu()?.querySelector('.menu-head')?.textContent).toBe('Open in a new tab');
    expect(labels()).toEqual(['Closed', 'Automation', 'New task']);
    expect(menu()?.classList.contains('menu-full')).toBe(false);
    expect(menu()?.querySelector('.menu-reason')).toBeNull();
    expect(items().some((item) => item.getAttribute('aria-disabled') === 'true')).toBe(false);
    expect(calls).toEqual(['ready']);
  });

  it('counts a page open in another pane as already open', async () => {
    await mounted({
      panes: [
        view(['backlog']).panes[0] as PaneView,
        { selected: 8, tabs: [tab(8, 'Closed', 'closed'), tab(9, 'Settings', 'settings')] },
      ],
      focused: 0,
      split: [0.5],
      full: false,
    });
    expect(labels()).toEqual(['Automation', 'New task']);
  });

  it('with every page open only New task is left', async () => {
    await mounted(view(['backlog', 'closed', 'automation', 'settings']));
    expect(labels()).toEqual(['New task']);
    expect(menu()?.getAttribute('aria-label')).toBe('Open');
    for (const part of ['.menu-head', '.menu-reason', '.menu-sep']) {
      expect(menu()?.querySelector(part), part).toBeNull();
    }
  });

  it('with every page open at the tab limit the menu is still New task alone', async () => {
    await mounted(view(['backlog', 'closed', 'automation', 'settings'], true));
    expect(labels()).toEqual(['New task']);
    for (const part of ['.menu-head', '.menu-reason', '.menu-sep']) {
      expect(menu()?.querySelector(part), part).toBeNull();
    }
  });

  it('at the tab limit the page items are disabled with the reason and New task is not', async () => {
    await mounted(view(['backlog'], true));
    expect(menu()?.classList.contains('menu-full')).toBe(true);
    const reason = menu()?.querySelector('.menu-reason');
    expect(reason?.textContent).toBe('20 tabs open: close one first');
    const [closed, automation, settings, newTask] = items();
    for (const page of [closed, automation, settings]) {
      expect(page?.getAttribute('aria-disabled')).toBe('true');
      expect(page?.getAttribute('aria-describedby')).toBe(reason?.id);
    }
    expect(newTask?.getAttribute('aria-disabled')).toBeNull();
    expect(newTask?.getAttribute('aria-describedby')).toBeNull();
  });

  it('starts with focus on the first row', async () => {
    await mounted(view(['backlog']));
    expect(document.activeElement).toBe(items()[0]);
  });

  it('choosing a page opens it and then closes the menu; New task asks for a task', async () => {
    const page = await mounted(view(['backlog']));
    items()[1]?.click();
    await settle();
    expect(page.calls.slice(1)).toEqual(['open automation', 'close choice']);

    root.replaceChildren();
    const task = await mounted(view(['backlog']));
    items().at(-1)?.click();
    await settle();
    expect(task.calls.slice(1)).toEqual(['new task', 'close choice']);
  });

  it('choosing a page for an unfocused pane focuses that pane first', async () => {
    const { calls } = await mounted(
      {
        panes: [view([]).panes[0] as PaneView, { selected: 8, tabs: [tab(8, 'Other', 'task')] }],
        focused: 0,
        split: [0.5],
        full: false,
      },
      1,
    );
    items()[0]?.click();
    await settle();
    expect(calls.slice(1)).toEqual(['focus pane 1', 'open backlog', 'close choice']);
  });

  it('arrows move over every row and Enter on a disabled one does nothing', async () => {
    const { calls } = await mounted(view(['backlog'], true));
    press(document.activeElement as Element, 'ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    press(document.activeElement as Element, 'End');
    expect(document.activeElement).toBe(items().at(-1));
    press(document.activeElement as Element, 'ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    press(document.activeElement as Element, 'ArrowUp');
    expect(document.activeElement).toBe(items().at(-1));
    press(document.activeElement as Element, 'Home');
    expect(document.activeElement).toBe(items()[0]);

    items()[0]?.click();
    await settle();
    expect(calls).toEqual(['ready']);
  });

  it('Escape and Tab close the menu asking for focus to return, once', async () => {
    const escape = await mounted(view(['backlog']));
    press(document.activeElement as Element, 'Escape');
    press(document.activeElement as Element, 'Escape');
    expect(escape.calls.slice(1)).toEqual(['close escape']);

    root.replaceChildren();
    const tabbed = await mounted(view(['backlog']));
    press(document.activeElement as Element, 'Tab');
    expect(tabbed.calls.slice(1)).toEqual(['close escape']);
  });

  it('losing focus closes the menu as dismissed', async () => {
    const { calls } = await mounted(view(['backlog']));
    window.dispatchEvent(new Event('blur'));
    expect(calls.slice(1)).toEqual(['close dismiss']);
  });

  it('a new layout closes the menu, except while a choice is being made', async () => {
    const idle = await mounted(view(['backlog']));
    idle.changed();
    expect(idle.calls.slice(1)).toEqual(['close layout']);

    root.replaceChildren();
    const choosing = await mounted(view(['backlog']));
    items()[0]?.click();
    choosing.changed();
    await settle();
    expect(choosing.calls.slice(1)).toEqual(['open closed', 'close choice']);
  });

  it('reports a failed open and still closes the menu', async () => {
    const fake = fakeBackend(view(['backlog']));
    const failing: MenuBackend = {
      ...fake.backend,
      open: async () => {
        throw new Error('refused');
      },
    };
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mountMenu(root, failing);
    items()[0]?.click();
    await settle();
    expect(report).toHaveBeenCalledWith('open failed');
    expect(fake.calls).toEqual(['ready', 'close choice']);
    report.mockRestore();
  });
});
