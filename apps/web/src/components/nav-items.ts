import type { Icon } from '@phosphor-icons/react';

import { GearSix, Kanban, ListBullets, Repeat } from './icons.js';

export interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: Icon;
}

export const MULTI_SERVER_PATHS: readonly string[] = ['/', '/list'];

export const SETTINGS_PATH = '/settings';

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Board', icon: Kanban },
  { to: '/list', label: 'List', icon: ListBullets },
  { to: '/automation', label: 'Automation', icon: Repeat },
];

export const SETTINGS_ITEM: NavItem = { to: SETTINGS_PATH, label: 'Settings', icon: GearSix };
