import type { DeviceKind, UiAccountSummary } from '@rumo/contract';

import type { BadgeLook } from '../../components/badge-maps.js';
import { Browser, Desktop, DeviceMobile, MapPin } from '../../components/icons.js';
import { agoText, parseTime } from '../../time/format.js';
import { addedOn } from './machine-model.js';

const muted = {
  weight: 'bold',
  color: 'var(--rumo-status-closed)',
  background: 'var(--rumo-status-closed-subtle)',
} as const;

export const DEVICE_KIND_LOOKS: Readonly<Record<DeviceKind, BadgeLook>> = {
  session: { label: 'Browser sign-in', icon: Browser, ...muted },
  paired: { label: 'Paired app', icon: DeviceMobile, ...muted },
  machine: { label: 'Machine', icon: Desktop, ...muted },
};

export const THIS_DEVICE_LOOK: BadgeLook = {
  label: 'This device',
  icon: MapPin,
  weight: 'bold',
  color: 'var(--rumo-text-strong)',
  background: 'var(--rumo-info-subtle)',
};

export const usageMeta = (
  createdAt: string,
  lastUsedAt: string | null,
  now: number,
): readonly string[] => {
  const used = parseTime(lastUsedAt);
  return [
    `Added ${addedOn(createdAt)}`,
    used === null ? 'Never used' : `Last used ${agoText(used, now)}`,
  ];
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const deletionSummary = (counts: {
  readonly tasks: number;
  readonly schedules: number;
  readonly machines: number;
  readonly notes: number;
  readonly running: number;
}): string => {
  const stored = `${count(counts.tasks, 'task', 'tasks')}, ${count(counts.schedules, 'schedule', 'schedules')}, ${count(counts.machines, 'machine', 'machines')} and ${count(counts.notes, 'note', 'notes')}.`;
  if (counts.running === 0) return stored;
  return `${stored} ${counts.running === 1 ? '1 task is running.' : `${counts.running} tasks are running.`}`;
};

export const summaryCounts = (
  summary: UiAccountSummary,
): readonly { readonly value: number; readonly word: string }[] =>
  (
    [
      [summary.tasks, 'task', 'tasks'],
      [summary.running, 'running', 'running'],
      [summary.schedules, 'schedule', 'schedules'],
      [summary.machines, 'machine', 'machines'],
      [summary.linkRules + summary.titleRules, 'rule', 'rules'],
      [summary.notes, 'note', 'notes'],
      [summary.taskPrs, 'pull request', 'pull requests'],
      [summary.sharedAgents, 'agent', 'agents'],
      [summary.transcriptRuns, 'transcript', 'transcripts'],
      [summary.projects, 'project', 'projects'],
      [summary.directories, 'directory', 'directories'],
    ] as const
  ).map(([value, one, many]) => ({ value, word: value === 1 ? one : many }));
