import type { DeviceKind } from '@rumo/contract';

import type { Permission } from '../../components/index.js';
import { CLAUDE_DECIDES, runDefaultsText, type RunDefaults } from '../../run-defaults/index.js';

const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const listed = (parts: readonly (string | null)[]): string | null => {
  const present = parts.filter((part) => part !== null);
  return present.length === 0 ? null : present.join(', ');
};

export const countValue = (n: number | undefined, one: string, many: string): string | null =>
  n === undefined || n === 0 ? null : counted(n, one, many);

export const accountValue = (name: string, passkeys: number | undefined): string | null =>
  passkeys === undefined
    ? null
    : [name, countValue(passkeys, 'passkey', 'passkeys')]
        .filter((part) => part !== null)
        .join(' · ');

export const devicesValue = (
  devices: readonly { readonly kind: DeviceKind }[] | undefined,
): string | null => {
  if (devices === undefined) return null;
  const of = (kind: DeviceKind): number => devices.filter((device) => device.kind === kind).length;
  return listed([
    countValue(of('session'), 'sign-in', 'sign-ins'),
    countValue(of('paired'), 'paired app', 'paired apps'),
    countValue(of('machine'), 'machine', 'machines'),
  ]);
};

const PERMISSION_SHORT: Readonly<Record<Permission, string | null>> = {
  granted: null,
  default: 'not allowed in this browser yet',
  denied: 'blocked in this browser',
  unsupported: 'this browser cannot show them',
};

export const notificationsValue = (
  enabled: boolean | undefined,
  permission: Permission,
  native: boolean,
): string | null => {
  if (enabled === undefined) return null;
  if (!enabled) return 'Off';
  const short = native ? null : PERMISSION_SHORT[permission];
  return short === null ? 'On' : `On · ${short}`;
};

export const taskDefaultsValue = (account: RunDefaults | undefined): string | null =>
  account === undefined ? null : (runDefaultsText(account) ?? CLAUDE_DECIDES);

export const themeValue = (theme: string | null, scheme: string): string | null =>
  theme === null ? null : `${theme} · ${scheme}`;

export const projectsValue = (
  projects: readonly { readonly archived: boolean }[] | undefined,
): string | null => {
  if (projects === undefined) return null;
  const archived = projects.filter((project) => project.archived).length;
  return listed([
    countValue(projects.length, 'project', 'projects'),
    archived === 0 ? null : `${archived} archived`,
  ]);
};

export const serversValue = <Server extends { readonly word: string | null }>(
  servers: readonly Server[] | undefined,
): readonly (Server & { readonly word: string })[] | null => {
  if (servers === undefined || servers.length === 0) return null;
  const answered = servers.filter(
    (server): server is Server & { readonly word: string } => server.word !== null,
  );
  return answered.length < servers.length ? null : answered;
};
