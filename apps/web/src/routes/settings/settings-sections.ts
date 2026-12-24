import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import {
  Bell,
  Desktop,
  Devices,
  FolderSimple,
  HardDrives,
  Info,
  LinkSimple,
  LockSimple,
  Robot,
  Swatches,
  TextAa,
  User,
  UserCircle,
} from '../../components/icons.js';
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
  useThemeValue,
  useTitlesValue,
} from './section-value-hooks.js';
import { useVersionsLine } from './versions-line.js';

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
    lead: "Your account's key. Every browser, app and machine that opens your data relies on it.",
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
    lead: 'The theme follows your account to every device. Light, dark or system is kept by each device.',
    icon: Swatches,
    useValue: useThemeValue,
  },
  {
    path: 'projects',
    label: 'Projects',
    group: 'Projects',
    scope: 'account',
    lead: 'The project pill in the header picks from this list.',
    icon: FolderSimple,
    useValue: useProjectsValue,
  },
  {
    path: 'links',
    label: 'Links',
    group: 'Board rules',
    scope: 'account',
    lead: 'One set for every project. Only your browsers read it.',
    icon: LinkSimple,
    useValue: useLinksValue,
  },
  {
    path: 'titles',
    label: 'Titles',
    group: 'Board rules',
    scope: 'account',
    lead: 'One set for every project, applied to new tasks.',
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
    path: 'machines',
    label: 'Machines',
    group: 'Machines',
    scope: null,
    lead: 'One row per machine of your account. Open one to see what belongs to it.',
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
    path: 'versions',
    label: 'Versions',
    group: 'About',
    scope: null,
    lead: 'This browser and this server.',
    icon: Info,
    useValue: useVersionsLine,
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
  feeds: FEEDS_HREF,
};

export const MACHINES_BASE = `${SETTINGS_BASE}/machines`;

export const machineHref = (name: string): string => `${MACHINES_BASE}/${encodeURIComponent(name)}`;

const nameOf = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export const drilledAt = (
  pathname: string,
  machines?: readonly string[],
  projects?: readonly { readonly id: string; readonly label: string }[],
): {
  readonly back: { readonly to: string; readonly label: string };
  readonly title: string;
} | null => {
  const [, , segment, name] = pathname.replace(/\/$/, '').split('/');
  if (segment === 'machines' && name !== undefined) {
    const shown = nameOf(name);
    if (machines === undefined || machines.includes(shown)) {
      return { back: { to: MACHINES_BASE, label: 'Machines' }, title: shown };
    }
  }
  if (segment === 'projects' && name !== undefined) {
    const shown = nameOf(name);
    const project = projects?.find((entry) => entry.id === shown);
    if (project !== undefined) {
      return { back: { to: PROJECTS_BASE, label: 'Projects' }, title: project.label };
    }
  }
  const section = sectionAt(pathname);
  return section === null
    ? null
    : { back: { to: SETTINGS_BASE, label: 'Settings' }, title: section.label };
};
