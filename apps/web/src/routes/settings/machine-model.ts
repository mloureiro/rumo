import type { MachineState } from '@rumo/contract';

import { parseUsage, type PresentMachine } from '../../components/machines/index.js';
import { agoText, parseTime } from '../../time/format.js';

export const STATUS_TEXT: Readonly<Record<MachineState, string>> = {
  unknown: 'unknown',
  incompatible: 'incompatible',
  outdated: 'outdated',
  current: 'current',
};

export type PresenceWord = 'Online' | 'Offline' | 'Stopped' | 'Never seen';

export interface PresenceText {
  readonly word: PresenceWord | null;
  readonly since: string | null;
}

export function presenceWord(present: PresentMachine, now: number): PresenceText {
  const { stopped } = present;
  if (stopped) {
    const since = stopped.since === null ? null : `Stopped ${agoText(stopped.since, now)}`;
    return { word: 'Stopped', since };
  }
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
  const usage = parseUsage(text);
  const windows = usage?.windows as
    Record<string, { percent?: unknown; resetsAt?: unknown } | undefined> | null | undefined;
  const reached: readonly unknown[] = Array.isArray(usage?.reached) ? usage.reached : [];
  return WINDOW_NAMES.flatMap(([name, label]) => {
    const { percent, resetsAt } = windows?.[name] ?? {};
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
};

export const currentWindows = (
  windows: readonly UsageWindow[],
  now: number,
): readonly UsageWindow[] =>
  windows.filter((window) => window.resetsAt === null || window.resetsAt > now);

export const holdsUntil = (heldUntil: ReadonlyMap<string, number>, now: number): number | null => {
  const ends = [...heldUntil.values()].filter((until) => until > now);
  return ends.length === 0 ? null : Math.max(...ends);
};

export const cliFix = (
  machine: { readonly name: string; readonly clientVersion: string | null },
  versionToInstall: string | null,
): string => {
  const outdated =
    machine.clientVersion === null
      ? 'Its CLI is outdated.'
      : `CLI ${machine.clientVersion} is outdated.`;
  const fix =
    versionToInstall === null
      ? `Update the CLI on ${machine.name}.`
      : `Install ${versionToInstall} on ${machine.name}.`;
  return `${outdated} ${fix}`;
};

export const windowText = (window: UsageWindow): string => `${window.label} ${window.percent}%`;
