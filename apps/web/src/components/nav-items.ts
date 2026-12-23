import type { Icon } from '@phosphor-icons/react';

import { Archive, GearSix, Kanban, Repeat, Tray } from './icons.js';
import type { NavCountKind } from './NavCount.js';

export interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: Icon;
  readonly count?: NavCountKind;
  readonly setApart?: boolean;
}

export const MULTI_SERVER_PATHS: readonly string[] = ['/', '/list', '/backlog'];

export const SETTINGS_PATH = '/settings';

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Board', icon: Kanban, count: 'needs-me' },
  { to: '/backlog', label: 'Backlog', icon: Tray, count: 'proposals' },
  { to: '/closed', label: 'Closed', icon: Archive },
  { to: '/automation', label: 'Automation', icon: Repeat, setApart: true },
];

export const SETTINGS_ITEM: NavItem = { to: SETTINGS_PATH, label: 'Settings', icon: GearSix };
