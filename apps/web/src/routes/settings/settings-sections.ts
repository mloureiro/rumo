import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import {
  Bell,
  Desktop,
  Devices,
  DownloadSimple,
  FolderSimple,
  HardDrives,
  LinkSimple,
  LockSimple,
  Robot,
  SlidersHorizontal,
  Swatches,
  TextAa,
  User,
  UserCircle,
} from '../../components/icons.js';
import { MACHINES_BASE, machineHref } from '../../components/machines/index.js';
import { PROJECTS_BASE } from '../../projects/index.js';
import { FEEDS_HREF } from '../automation/index.js';
import {
  useAccountValue,
  useAgentsValue,
  useDevicesValue,
  useEncryptionValue,
  useLinksValue,
  useMachinesValue,
  useNotificationsValue,
  useProjectsValue,
  useServersValue,
  useTaskDefaultsValue,
  useThemeValue,
  useTitlesValue,
} from './section-value-hooks.js';
import { useUpdatesValue } from './versions-line.js';

export const SETTINGS_BASE = '/settings';

export type SettingsGroup = 'Account' | 'Projects' | 'Board rules' | 'Machines' | 'About';

export type SettingsScope = 'account' | 'device';

export const SCOPE_TAGS: Readonly<
  Record<SettingsScope, { readonly text: string; readonly icon: Icon }>
> = {
  account: { text: 'Follows your account.', icon: UserCircle },
  device: { text: 'This device only.', icon: Desktop },
};

export interface SettingsSection {
  readonly path: string;
  readonly label: string;
  readonly group: SettingsGroup;
  readonly scope: SettingsScope | null;
  readonly lead: string | null;
  readonly icon: Icon;
  readonly useValue: () => ReactNode;
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  'Account',
  'Projects',
  'Board rules',
  'Machines',
  'About',
];

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    path: 'account',
    label: 'Account',
    group: 'Account',
    scope: 'account',
    lead: null,
    icon: User,
    useValue: useAccountValue,
  },
  {
    path: 'encryption',
    label: 'Encryption',
    group: 'Account',
    scope: 'account',
    lead: null,
    icon: LockSimple,
    useValue: useEncryptionValue,
  },
  {
    path: 'devices',
    label: 'Devices',
    group: 'Account',
    scope: 'account',
    lead: null,
    icon: Devices,
    useValue: useDevicesValue,
  },
  {
    path: 'notifications',
    label: 'Notifications',
    group: 'Account',
    scope: 'account',
    lead: null,
    icon: Bell,
    useValue: useNotificationsValue,
  },
  {
    path: 'theme',
    label: 'Theme',
    group: 'Account',
    scope: null,
    lead: null,
    icon: Swatches,
    useValue: useThemeValue,
  },
  {
    path: 'projects',
    label: 'Projects',
    group: 'Projects',
    scope: 'account',
    lead: null,
    icon: FolderSimple,
    useValue: useProjectsValue,
  },
  {
    path: 'links',
    label: 'Links',
    group: 'Board rules',
    scope: 'account',
    lead: null,
    icon: LinkSimple,
    useValue: useLinksValue,
  },
  {
    path: 'titles',
    label: 'Titles',
    group: 'Board rules',
    scope: 'account',
    lead: null,
    icon: TextAa,
    useValue: useTitlesValue,
  },
  {
    path: 'agents',
    label: 'Agents',
    group: 'Board rules',
    scope: 'account',
    lead: "Shared by all your machines. Pushed from a machine's config; read-only here.",
    icon: Robot,
    useValue: useAgentsValue,
  },
  {
    path: 'defaults',
    label: 'Task defaults',
    group: 'Board rules',
    scope: null,
    lead: null,
    icon: SlidersHorizontal,
    useValue: useTaskDefaultsValue,
  },
  {
    path: 'machines',
    label: 'Machines',
    group: 'Machines',
    scope: null,
    lead: null,
    icon: Desktop,
    useValue: useMachinesValue,
  },
  {
    path: 'servers',
    label: 'Servers',
    group: 'Machines',
    scope: 'device',
    lead: 'The servers this browser connects to.',
    icon: HardDrives,
    useValue: useServersValue,
  },
  {
    path: 'updates',
    label: 'Updates',
    group: 'About',
    scope: null,
    lead: null,
    icon: DownloadSimple,
    useValue: useUpdatesValue,
  },
];

export const settingsHref = (section: SettingsSection): string =>
  `${SETTINGS_BASE}/${section.path}`;

export const sectionAt = (pathname: string): SettingsSection | null => {
  const [, , segment] = pathname.split('/');
  return SETTINGS_SECTIONS.find((section) => section.path === segment) ?? null;
};

export const SETTINGS_TAB_REDIRECTS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(SETTINGS_SECTIONS.map((section) => [section.path, settingsHref(section)])),
  versions: `${SETTINGS_BASE}/updates`,
  feeds: FEEDS_HREF,
};

export { MACHINES_BASE, machineHref };

const nameOf = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export const backAt = (
  pathname: string,
  machines?: readonly string[],
  projects?: readonly { readonly id: string }[],
): { readonly to: string; readonly label: string } | null => {
  const [, , segment, name] = pathname.replace(/\/$/, '').split('/');
  if (segment === 'machines' && name !== undefined) {
    const shown = nameOf(name);
    if (machines === undefined || machines.includes(shown)) {
      return { to: MACHINES_BASE, label: 'Machines' };
    }
  }
  if (segment === 'projects' && name !== undefined) {
    const shown = nameOf(name);
    if (projects?.some((entry) => entry.id === shown)) {
      return { to: PROJECTS_BASE, label: 'Projects' };
    }
  }
  const section = sectionAt(pathname);
  return section === null ? null : { to: SETTINGS_BASE, label: 'Settings' };
};
