import type { Icon } from '@phosphor-icons/react';

import { Kanban, Lightning, ListBullets } from './icons.js';

export interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: Icon;
}

export const MULTI_SERVER_PATHS: readonly string[] = ['/', '/list'];

export const SERVERS_PATH = '/settings/servers';
export const SETTINGS_PATH = '/settings';

export const MORE_PATH = '/more';

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Board', icon: Kanban },
  { to: '/list', label: 'List', icon: ListBullets },
  { to: '/automation', label: 'Automation', icon: Lightning },
];
