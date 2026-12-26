import type { MachineState } from '@rumo/contract';

import { parseUsage, type PresentMachine } from '../../components/machines/index.js';
import { agoText, parseTime } from '../../time/format.js';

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
  readonly running: number | null;
}

export const runningText = (running: number | null): readonly string[] =>
  running === null || running === 0 ? [] : [`${running} running`];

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

export const usageLines = (text: string | null): readonly string[] =>
  Object.entries(parseUsage(text) ?? {})
    .filter((entry): entry is [string, number] => Number.isFinite(entry[1]))
    .map(([name, value]) => `${name} ${value.toLocaleString('en-US')}`);

export interface UsageWindow {
  readonly label: string;
  readonly percent: number;
  readonly resetsAt: number | null;
  readonly reached: boolean;
}

const WINDOW_NAMES = [
  ['fiveHour', '5-hour'],
  ['sevenDay', 'Weekly'],
] as const;

export const usageWindows = (text: string | null): readonly UsageWindow[] => {
  if (text === null) return [];
  try {
    const parsed = JSON.parse(text) as {
      windows?: Record<string, { percent?: unknown; resetsAt?: unknown } | undefined>;
      reached?: unknown;
    } | null;
    const reached: readonly unknown[] = Array.isArray(parsed?.reached) ? parsed.reached : [];
    return WINDOW_NAMES.flatMap(([name, label]) => {
      const { percent, resetsAt } = parsed?.windows?.[name] ?? {};
      return typeof percent === 'number' && Number.isFinite(percent)
        ? [
            {
              label,
              percent,
              resetsAt: typeof resetsAt === 'string' ? parseTime(resetsAt) : null,
              reached: reached.includes(name),
            },
          ]
        : [];
    });
  } catch {
    return [];
  }
};

export const currentWindows = (
  windows: readonly UsageWindow[],
  now: number,
): readonly UsageWindow[] =>
  windows.filter((window) => window.resetsAt === null || window.resetsAt > now);

export const windowText = (window: UsageWindow): string => `${window.label} ${window.percent}%`;
