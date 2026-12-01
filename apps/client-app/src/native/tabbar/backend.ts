import { getCurrentWebview } from '@tauri-apps/api/webview';

import { command } from '../shared/invoke.js';
import type { LayoutView } from '../shared/layout.js';

export type { LayoutView, OpenableKind, PageKind, PaneView, TabView } from '../shared/layout.js';

export interface MenuChange {
  readonly pane: number;
  readonly open: boolean;
  readonly restoreFocus: boolean;
}

export interface MenuAnchor {
  readonly pane: number;
  readonly left: number;
  readonly bottom: number;
}

export interface TabbarBackend {
  snapshot(): Promise<LayoutView>;
  select(tab: number): Promise<void>;
  close(tab: number): Promise<void>;
  cycle(direction: 'next' | 'previous'): Promise<void>;
  split(): Promise<void>;
  openMenu(anchor: MenuAnchor): Promise<void>;
  onMenuChanged(handler: (change: MenuChange) => void): Promise<void>;
  move(tab: number, pane: number): Promise<void>;
  closePane(pane: number): Promise<void>;
  focusPane(pane: number): Promise<void>;
  resize(divider: number, ratio: number, commit: boolean): Promise<void>;
  onChanged(handler: (view: LayoutView) => void): Promise<void>;
  banner(): Promise<string | null>;
  onBanner(handler: (text: string | null) => void): Promise<void>;
}

export const tauriBackend: TabbarBackend = {
  snapshot: () => command<LayoutView>('tabs_snapshot'),
  select: (tab) => command('tab_select', { tab }),
  close: (tab) => command('tab_close', { tab }),
  cycle: (dir) => command('tab_cycle', { dir }),
  split: () => command('tab_split'),
  openMenu: ({ pane, left, bottom }) => command('menu_open', { pane, left, bottom }),
  onMenuChanged: async (handler) => {
    await getCurrentWebview().listen<MenuChange>('menu-changed', (event) => {
      handler(event.payload);
    });
  },
  move: (tab, pane) => command('tab_move', { tab, pane }),
  closePane: (pane) => command('pane_close', { pane }),
  focusPane: (pane) => command('pane_focus', { pane }),
  resize: (index, ratio, commit) => command('split_resize', { index, ratio, commit }),
  onChanged: async (handler) => {
    await getCurrentWebview().listen<LayoutView>('tabs-changed', (event) => {
      handler(event.payload);
    });
  },
  banner: () => command<string | null>('tabbar_banner'),
  onBanner: async (handler) => {
    await getCurrentWebview().listen<string | null>('banner-changed', (event) => {
      handler(event.payload);
    });
  },
};
