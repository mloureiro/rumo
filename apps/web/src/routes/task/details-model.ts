import {
  EFFORTS,
  MODEL_ALIASES,
  PRIORITIES,
  type Effort,
  type Priority,
  type TaskStatus,
} from '@rumo/contract';

import type { PillOption } from '../../components/pill-option.js';
import type { Lane } from '../../tasks/catalog-model.js';
import { tokensText, type ContextUsage } from '../../tasks/context-model.js';
import type { TaskPr } from './task-model.js';

export const DEFAULT_VALUE = '';
export const ANY_LANE = 'Any lane';
export const ANY_MACHINE_TEXT = 'Any machine';
export const DEFAULT_AGENT = 'Default agent';
export const UNREADABLE_AGENT = 'Unreadable agent';

export const RUNNING_LOCK = 'Locked while the task is running';
export const WAITING_LOCK = 'Locked while the task is waiting';
export const SCHEDULE_LOCK = 'A schedule’s task stays in its schedule’s project';
export const AGENT_LOCK = 'Chosen when the task was created';

export const titled = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

export const priorityOptions = (): readonly PillOption[] =>
  PRIORITIES.map((priority) => ({ value: priority, label: titled(priority) }));

export const effortOptions = (): readonly PillOption[] => [
  { value: DEFAULT_VALUE, label: 'Default effort' },
  ...EFFORTS.map((effort) => ({ value: effort, label: titled(effort) })),
];

export function modelOptions(current: string | null): readonly PillOption[] {
  const options: PillOption[] = [
    { value: DEFAULT_VALUE, label: 'Default' },
    ...MODEL_ALIASES.map((model) => ({ value: model.value, label: model.label })),
  ];
  if (current !== null && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: current });
  }
  return options;
}

export function laneNames(
  lanesByMachine: ReadonlyMap<string, readonly Lane[]>,
  machine: string | null,
): readonly string[] {
  const sources =
    machine === null ? [...lanesByMachine.values()] : [lanesByMachine.get(machine) ?? []];
  const names = new Set<string>();
  for (const lanes of sources) for (const lane of lanes) names.add(lane.name);
  return [...names];
}

export function laneOptions(
  lanesByMachine: ReadonlyMap<string, readonly Lane[]>,
  machine: string | null,
  current: string | null,
): readonly PillOption[] | null {
  const names = laneNames(lanesByMachine, machine);
  if (names.length === 0) return null;
  const listed = current === null || names.includes(current) ? names : [...names, current];
  return [
    { value: DEFAULT_VALUE, label: ANY_LANE },
    ...listed.map((name) => ({ value: name, label: name })),
  ];
}

export function pullRequestSummary(prs: readonly TaskPr[]): string {
  const counts = { open: 0, merged: 0, closed: 0 };
  for (const pr of prs) if (pr.state !== null) counts[pr.state] += 1;
  const known = counts.open + counts.merged + counts.closed;
  if (known === 0) return String(prs.length);
  return (['open', 'merged', 'closed'] as const)
    .filter((state) => counts[state] > 0)
    .map((state) => `${counts[state]} ${state}`)
    .join(', ');
}

export const contextSummary = ({ used, limit }: ContextUsage): string =>
  limit === null ? `${tokensText(used)} tokens used` : `${limit.percent}% used`;

export function placeTarget(machine: string | null, path: string | null): string {
  if (machine === null) return 'any machine';
  return path === null ? machine : `${machine} · ${path}`;
}

export const isPriority = (value: string): value is Priority =>
  (PRIORITIES as readonly string[]).includes(value);

export const isEffort = (value: string): value is Effort =>
  (EFFORTS as readonly string[]).includes(value);

export function trimLabel(draft: string, labels: readonly string[]): string | null {
  const label = draft.trim();
  return label === '' || labels.includes(label) ? null : label;
}

export type LockedField = 'project' | 'place' | 'lane' | 'agent';

export interface FieldLock {
  readonly field: LockedField;
  readonly name: string;
  readonly reason: string;
}

export function settingsLocks(task: {
  readonly status: TaskStatus;
  readonly scheduleId: string | null;
}): readonly FieldLock[] {
  const busy =
    task.status === 'running' ? RUNNING_LOCK : task.status === 'waiting' ? WAITING_LOCK : null;
  const locks: FieldLock[] = [];
  const projectReason = busy ?? (task.scheduleId === null ? null : SCHEDULE_LOCK);
  if (projectReason !== null) {
    locks.push({ field: 'project', name: 'Project', reason: projectReason });
  }
  if (busy !== null) {
    const name = task.status === 'running' ? 'Running on' : 'Runs on';
    locks.push({ field: 'place', name, reason: busy });
  }
  if (task.status === 'running') {
    locks.push({ field: 'lane', name: 'Lane', reason: RUNNING_LOCK });
  }
  locks.push({ field: 'agent', name: 'Agent', reason: AGENT_LOCK });
  return locks;
}

export function lockLine(locks: readonly Pick<FieldLock, 'name' | 'reason'>[]): string | null {
  if (locks.length === 0) return null;
  const reasons = [...new Set(locks.map((lock) => lock.reason))];
  return reasons
    .map((reason) => {
      const names = locks.filter((lock) => lock.reason === reason).map((lock) => lock.name);
      return `${names.join(', ')}: ${reason}.`;
    })
    .join(' ');
}
