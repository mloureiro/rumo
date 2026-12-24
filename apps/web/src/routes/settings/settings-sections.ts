import type { Icon } from '@phosphor-icons/react';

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

export const SETTINGS_BASE = '/settings';

export type SettingsGroup = 'Account' | 'Projects' | 'Board rules' | 'Machines' | 'About';

export interface SettingsSection {
  readonly path: string;
  readonly label: string;
  readonly group: SettingsGroup;
  readonly blurb: string;
  readonly scope: string;
  readonly scopeIcon: Icon;
  readonly icon: Icon;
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
    blurb: 'Passkeys, export, import, delete',
    scope: 'Your account on this server.',
    scopeIcon: UserCircle,
    icon: User,
  },
  {
    path: 'encryption',
    label: 'Encryption',
    group: 'Account',
    blurb: 'Your passphrase',
    scope: "Your account's key. Every browser, app and machine that opens your data relies on it.",
    scopeIcon: UserCircle,
    icon: LockSimple,
  },
  {
    path: 'devices',
    label: 'Devices',
    group: 'Account',
    blurb: 'Browsers, apps and machines it accepts',
    scope: 'Your account on this server: browser sign-ins, paired apps and machines.',
    scopeIcon: UserCircle,
    icon: Devices,
  },
  {
    path: 'notifications',
    label: 'Notifications',
    group: 'Account',
    blurb: 'When a task needs you',
    scope: 'Follows your account. Each browser keeps its own permission.',
    scopeIcon: UserCircle,
    icon: Bell,
  },
  {
    path: 'theme',
    label: 'Theme',
    group: 'Account',
    blurb: 'Colours, light and dark',
    scope:
      'The theme follows your account to every device. Light, dark or system is kept by each device.',
    scopeIcon: UserCircle,
    icon: Swatches,
  },
  {
    path: 'projects',
    label: 'Projects',
    group: 'Projects',
    blurb: 'Rename, icon, archive, delete',
    scope: 'Your account on this server. The project pill in the header picks from this list.',
    scopeIcon: UserCircle,
    icon: FolderSimple,
  },
  {
    path: 'links',
    label: 'Links',
    group: 'Board rules',
    blurb: 'Turn ticket numbers into links',
    scope: 'Your account: one set for every project. Only your browsers read it.',
    scopeIcon: UserCircle,
    icon: LinkSimple,
  },
  {
    path: 'titles',
    label: 'Titles',
    group: 'Board rules',
    blurb: 'Title, icon and labels from a pattern',
    scope: 'Your account: one set for every project, applied to new tasks.',
    scopeIcon: UserCircle,
    icon: TextAa,
  },
  {
    path: 'agents',
    label: 'Agents',
    group: 'Board rules',
    blurb: 'Shared by all your machines',
    scope: "Shared by all your machines. Pushed from a machine's config; read-only here.",
    scopeIcon: Desktop,
    icon: Robot,
  },
  {
    path: 'machines',
    label: 'Machines',
    group: 'Machines',
    blurb: 'Each machine, its directories and feeds',
    scope: 'One row per machine of your account. Open one to see what belongs to it.',
    scopeIcon: Desktop,
    icon: Desktop,
  },
  {
    path: 'servers',
    label: 'Servers',
    group: 'Machines',
    blurb: 'The servers this browser connects to',
    scope: 'The servers this browser connects to.',
    scopeIcon: Desktop,
    icon: HardDrives,
  },
  {
    path: 'versions',
    label: 'Versions',
    group: 'About',
    blurb: 'This browser and this server',
    scope: 'This browser and this server.',
    scopeIcon: Info,
    icon: Info,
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
  feeds: '/automation',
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
