import { getCurrentWebview } from '@tauri-apps/api/webview';

import { command } from '../shared/invoke.js';
import type { LayoutView, OpenableKind } from '../shared/layout.js';

export type CloseReason = 'choice' | 'escape' | 'dismiss' | 'layout';

export interface MenuContext {
  readonly pane: number;
  readonly layout: LayoutView;
}

export interface MenuBackend {
  context(): Promise<MenuContext>;
  ready(height: number): Promise<void>;
  close(reason: CloseReason): Promise<void>;
  focusPane(pane: number): Promise<void>;
  open(kind: OpenableKind): Promise<void>;
  newTask(): Promise<void>;
  onLayout(handler: () => void): Promise<void>;
}

export const tauriBackend: MenuBackend = {
  context: () => command<MenuContext>('menu_context'),
  ready: (height) => command('menu_ready', { height }),
  close: (reason) => command('menu_close', { reason }),
  focusPane: (pane) => command('pane_focus', { pane }),
  open: (kind) => command('tab_open', { kind }),
  newTask: () => command('tab_new_task'),
  onLayout: async (handler) => {
    await getCurrentWebview().listen('tabs-changed', () => {
      handler();
    });
  },
};
