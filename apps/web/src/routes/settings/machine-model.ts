import type { MachineState } from '@rumo/contract';

import type { PresentMachine } from '../../components/machines/index.js';
import { agoText } from '../../time/format.js';

export const STATUS_TEXT: Readonly<Record<MachineState, string>> = {
  unknown: 'unknown',
  incompatible: 'incompatible',
  outdated: 'outdated',
  current: 'current',
};

export type PresenceWord = 'Online' | 'Offline' | 'Never seen';

export interface PresenceText {
  readonly word: PresenceWord | null;
  readonly since: string | null;
}

export function presenceWord(present: PresentMachine, now: number): PresenceText {
  if (present.lastSeenAt === null) return { word: 'Never seen', since: null };
  const since = `Last seen ${agoText(present.lastSeenAt, now)}`;
  if (present.online === null) return { word: null, since };
  return { word: present.online ? 'Online' : 'Offline', since };
}

export const needsAction = (state: MachineState): boolean => state !== 'current';

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export interface MachineCounts {
  readonly directories: number | null;
  readonly feeds: number | null;
  readonly pinned: number | null;
}

export function countsLine(counts: MachineCounts): readonly string[] {
  const parts: string[] = [];
  if (counts.directories === 0) parts.push('No directories');
  else if (counts.directories !== null) {
    parts.push(plural(counts.directories, 'directory', 'directories'));
  }
  if (counts.feeds !== null && counts.feeds > 0) parts.push(plural(counts.feeds, 'feed', 'feeds'));
  if (counts.pinned !== null && counts.pinned > 0) {
    parts.push(plural(counts.pinned, 'pinned schedule', 'pinned schedules'));
  }
  return parts;
}

export const usageLines = (text: string | null): readonly string[] => {
  if (text === null) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    return Object.entries(parsed)
      .filter((entry): entry is [string, number] => Number.isFinite(entry[1]))
      .map(([name, value]) => `${name} ${value.toLocaleString('en-US')}`);
  } catch {
    return [];
  }
};

export const addedOn = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
