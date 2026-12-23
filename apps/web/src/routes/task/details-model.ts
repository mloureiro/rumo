import { EFFORTS, MODEL_ALIASES, PRIORITIES, type Effort, type Priority } from '@rumo/contract';

import type { OfflineMachine } from '../../components/machines/index.js';
import { optionLabel, type PillOption } from '../../components/pill-option.js';
import type { Lane } from '../../tasks/catalog-model.js';
import { tokensText, type ContextUsage } from '../../tasks/context-model.js';
import type { TaskPr } from './task-model.js';

export const DEFAULT_VALUE = '';
export const ANY_LANE = 'Any lane';
export const ANY_MACHINE_TEXT = 'Any machine';

export const titled = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

export const priorityOptions = (): readonly PillOption[] =>
  PRIORITIES.map((priority) => ({ value: priority, label: titled(priority) }));

export const effortOptions = (): readonly PillOption[] => [
  { value: DEFAULT_VALUE, label: 'Default' },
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

export function detailsSummary(
  task: {
    readonly machine: string | null;
    readonly model: string | null;
    readonly effort: Effort | null;
  },
  offline: OfflineMachine | null,
  waitingFor = 0,
): string {
  const machine = task.machine ?? ANY_MACHINE_TEXT;
  const parts = [offline === null ? machine : `${machine} offline`];
  if (task.model !== null) {
    parts.push(optionLabel(modelOptions(task.model), task.model));
  }
  if (task.effort !== null) parts.push(`${task.effort} effort`);
  if (waitingFor > 0) parts.push(`waits for ${waitingFor}`);
  return parts.join(', ');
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

export const labelsSummary = (labels: readonly string[]): string =>
  labels.length === 0 ? 'None' : labels.join(', ');

export function followUpsSummary(
  total: number,
  proposed: number,
  startsByThemselves: boolean,
): string {
  if (total === 0) return startsByThemselves ? 'Start by themselves' : 'None';
  const parts = [
    String(total),
    proposed > 0 ? `${proposed} proposed` : null,
    startsByThemselves ? 'start by themselves' : null,
  ];
  return parts.filter((part) => part !== null).join(', ');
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
