import { h, icon } from '../shared/dom.js';
import type { LayoutView, OpenableKind } from '../shared/layout.js';

export type AddChoice = { readonly page: OpenableKind } | 'new-task';

export interface AddMenuHandlers {
  choose(choice: AddChoice): void;
  leave(): void;
}

export interface AddMenu {
  readonly element: HTMLElement;
  readonly items: readonly HTMLButtonElement[];
}

interface PageItem {
  readonly kind: OpenableKind;
  readonly label: string;
  readonly glyph: string;
}

const PAGES: readonly PageItem[] = [
  { kind: 'backlog', label: 'Backlog', glyph: 'tray' },
  { kind: 'closed', label: 'Closed', glyph: 'archive' },
  { kind: 'automation', label: 'Automation', glyph: 'repeat' },
  { kind: 'settings', label: 'Settings', glyph: 'gear-six' },
];

const FULL_REASON = '20 tabs open: close one first';
const REASON_ID = 'add-menu-reason';

function menuItem(label: string, glyph: string, disabled: boolean): HTMLButtonElement {
  const item = h(
    'button',
    { type: 'button', role: 'menuitem', class: 'menu-item', tabindex: '-1' },
    icon(glyph),
    label,
  );
  if (disabled) {
    item.setAttribute('aria-disabled', 'true');
    item.setAttribute('aria-describedby', REASON_ID);
  }
  return item;
}

export function buildAddMenu(view: LayoutView, handlers: AddMenuHandlers): AddMenu {
  const present = new Set(view.panes.flatMap((pane) => pane.tabs.map((tab) => tab.kind)));
  const missing = PAGES.filter((page) => !present.has(page.kind));
  const anyMissing = missing.length > 0;
  const element = h('div', {
    role: 'menu',
    'aria-label': 'Open',
    class: view.full ? 'menu menu-full' : 'menu',
  });
  if (anyMissing) {
    element.append(h('div', { class: 'menu-head' }, 'Open in a new tab'));
  }
  if (view.full && anyMissing) {
    element.append(h('div', { class: 'menu-reason', id: REASON_ID }, icon('info'), FULL_REASON));
  }
  const items: HTMLButtonElement[] = [];
  const add = (item: HTMLButtonElement, choice: AddChoice): void => {
    items.push(item);
    element.append(item);
    item.addEventListener('click', () => {
      if (item.getAttribute('aria-disabled') !== 'true') handlers.choose(choice);
    });
  };
  for (const page of missing) {
    add(menuItem(page.label, page.glyph, view.full), { page: page.kind });
  }
  if (anyMissing) element.append(h('div', { class: 'menu-sep', role: 'separator' }));
  add(menuItem('New task', 'plus', false), 'new-task');

  element.addEventListener('keydown', (event) => {
    const position = items.findIndex((item) => item === document.activeElement);
    const last = items.length - 1;
    const destinations: Record<string, number> = {
      ArrowDown: position >= last ? 0 : position + 1,
      ArrowUp: position <= 0 ? last : position - 1,
      Home: 0,
      End: last,
    };
    const destination = destinations[event.key];
    if (destination !== undefined) {
      event.preventDefault();
      items[destination]?.focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      handlers.leave();
    }
  });
  return { element, items };
}
