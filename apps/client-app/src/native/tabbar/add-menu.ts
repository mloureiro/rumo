import { h, icon } from '../shared/dom.js';
import type { LayoutView, OpenableKind } from './backend.js';

export type AddChoice = { readonly page: OpenableKind } | 'new-task';

export interface AddMenu {
  toggle(anchor: HTMLElement, view: LayoutView, choose: (choice: AddChoice) => void): void;
  close(restoreFocus?: boolean): void;
}

interface PageItem {
  readonly kind: OpenableKind;
  readonly label: string;
  readonly glyph: string;
}

const PAGES: readonly PageItem[] = [
  { kind: 'backlog', label: 'Backlog', glyph: 'tray' },
  { kind: 'closed', label: 'Closed', glyph: 'archive' },
  { kind: 'schedules', label: 'Schedules', glyph: 'repeat' },
  { kind: 'settings', label: 'Settings', glyph: 'gear-six' },
];

const FULL_REASON = '20 tabs open: close one first';
const REASON_ID = 'add-menu-reason';
const EDGE_GAP = 4;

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

export function createAddMenu(host: HTMLElement): AddMenu {
  let open: { menu: HTMLElement; anchor: HTMLElement } | undefined;

  const dismiss = (event: Event): void => {
    const target = event.target;
    if (open === undefined || !(target instanceof Node)) return;
    if (!open.menu.contains(target) && !open.anchor.contains(target)) close();
  };
  const leave = (): void => close();

  function close(restoreFocus = false): void {
    if (open === undefined) return;
    const { menu, anchor } = open;
    open = undefined;
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', dismiss, true);
    window.removeEventListener('blur', leave);
    if (restoreFocus) anchor.focus();
  }

  function build(view: LayoutView, choose: (choice: AddChoice) => void): HTMLElement {
    const present = new Set(view.panes.flatMap((pane) => pane.tabs.map((tab) => tab.kind)));
    const missing = PAGES.filter((page) => !present.has(page.kind));
    const menu = h(
      'div',
      { role: 'menu', 'aria-label': 'Open', class: view.full ? 'menu menu-full' : 'menu' },
      h('div', { class: 'menu-head' }, 'Open in a new tab'),
    );
    if (view.full) {
      menu.append(h('div', { class: 'menu-reason', id: REASON_ID }, icon('info'), FULL_REASON));
    }
    const items: HTMLButtonElement[] = [];
    const add = (item: HTMLButtonElement, choice: AddChoice): void => {
      items.push(item);
      menu.append(item);
      item.addEventListener('click', () => {
        if (item.getAttribute('aria-disabled') === 'true') return;
        close();
        choose(choice);
      });
    };
    for (const page of missing) {
      add(menuItem(page.label, page.glyph, view.full), { page: page.kind });
    }
    if (missing.length > 0) menu.append(h('div', { class: 'menu-sep', role: 'separator' }));
    add(menuItem('New task', 'plus', false), 'new-task');

    menu.addEventListener('keydown', (event) => {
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
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
      } else if (event.key === 'Tab') {
        close();
      }
    });
    return menu;
  }

  function toggle(
    anchor: HTMLElement,
    view: LayoutView,
    choose: (choice: AddChoice) => void,
  ): void {
    const reopen = open?.anchor !== anchor;
    close();
    if (!reopen) return;
    const menu = build(view, choose);
    host.append(menu);
    const hostBox = host.getBoundingClientRect();
    const anchorBox = anchor.getBoundingClientRect();
    const wanted = anchorBox.left - hostBox.left;
    const left = Math.max(EDGE_GAP, Math.min(wanted, hostBox.width - menu.offsetWidth - EDGE_GAP));
    menu.style.left = `${left}px`;
    menu.style.top = `${anchorBox.bottom - hostBox.top + 2}px`;
    anchor.setAttribute('aria-expanded', 'true');
    open = { menu, anchor };
    document.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('blur', leave);
    menu.querySelector<HTMLElement>('.menu-item')?.focus();
  }

  return { toggle, close };
}
