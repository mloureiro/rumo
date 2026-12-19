import type { DirectoryRefusal, TaskStatus } from '@rumo/contract';

export type StepKey = 'account' | 'machine' | 'project' | 'first-task';

export type StepState =
  | { readonly kind: 'done' }
  | { readonly kind: 'todo' }
  | { readonly kind: 'waiting'; readonly machine: string }
  | { readonly kind: 'pending' }
  | { readonly kind: 'refused'; readonly reason: DirectoryRefusal | null }
  | { readonly kind: 'running'; readonly taskId: string; readonly status: TaskStatus };

export const STEP_ORDER: readonly StepKey[] = ['account', 'machine', 'project', 'first-task'];

export interface SetupMachine {
  readonly name: string;
  readonly addedAt: number;
  readonly lastSeenAt: number | null;
}

export interface SetupProject {
  readonly id: string;
  readonly isDefault: boolean;
  readonly archived: boolean;
  readonly position: number;
}

export interface SetupRequest {
  readonly state: 'pending' | 'refused';
  readonly reason: DirectoryRefusal | null;
}

export interface SetupTask {
  readonly id: string;
  readonly status: TaskStatus;
  readonly projectId: string;
}

export interface SetupFacts {
  readonly machines: readonly SetupMachine[];
  readonly projects: readonly SetupProject[];
  readonly directoryCounts: ReadonlyMap<string, number>;
  readonly requests: readonly SetupRequest[];
  readonly tasks: readonly SetupTask[];
  readonly hasClosedTask: boolean;
}

export interface SetupState {
  readonly steps: Readonly<Record<StepKey, StepState>>;
  readonly next: StepKey | null;
  readonly guided: boolean;
  readonly projectId: string | null;
}

const DONE: StepState = { kind: 'done' };
const RAN_TO_ITS_END: readonly TaskStatus[] = ['needs-me', 'done'];
const IN_FLIGHT: readonly TaskStatus[] = ['todo', 'running', 'waiting'];

export function setupProjectOf(
  projects: readonly SetupProject[],
  directoryCounts: ReadonlyMap<string, number>,
): string | null {
  const open = projects.filter((project) => !project.archived);
  const withDirectory = open
    .filter((project) => (directoryCounts.get(project.id) ?? 0) > 0)
    .sort((a, b) => a.position - b.position)[0];
  if (withDirectory !== undefined) return withDirectory.id;
  return (open.find((project) => project.isDefault) ?? open[0])?.id ?? null;
}

function machineStep(machines: readonly SetupMachine[]): StepState {
  if (machines.some((machine) => machine.lastSeenAt !== null)) return DONE;
  const newest = [...machines].sort((a, b) => b.addedAt - a.addedAt)[0];
  return newest === undefined ? { kind: 'todo' } : { kind: 'waiting', machine: newest.name };
}

function projectStep(facts: SetupFacts, projectId: string | null): StepState {
  const hasDirectory = facts.projects.some(
    (project) => !project.archived && (facts.directoryCounts.get(project.id) ?? 0) > 0,
  );
  if (hasDirectory) return DONE;
  if (projectId === null) return { kind: 'todo' };
  if (facts.requests.some((request) => request.state === 'pending')) return { kind: 'pending' };
  const refused = facts.requests.find((request) => request.state === 'refused');
  return refused === undefined ? { kind: 'todo' } : { kind: 'refused', reason: refused.reason };
}

function firstTaskStep(facts: SetupFacts, projectId: string | null): StepState {
  if (facts.hasClosedTask || facts.tasks.some((task) => RAN_TO_ITS_END.includes(task.status))) {
    return DONE;
  }
  const flying = facts.tasks.find(
    (task) => task.projectId === projectId && IN_FLIGHT.includes(task.status),
  );
  return flying === undefined
    ? { kind: 'todo' }
    : { kind: 'running', taskId: flying.id, status: flying.status };
}

export function setupState(facts: SetupFacts): SetupState {
  const projectId = setupProjectOf(facts.projects, facts.directoryCounts);
  const steps: Record<StepKey, StepState> = {
    account: DONE,
    machine: machineStep(facts.machines),
    project: projectStep(facts, projectId),
    'first-task': firstTaskStep(facts, projectId),
  };
  return {
    steps,
    next: STEP_ORDER.find((key) => steps[key].kind !== 'done') ?? null,
    guided: steps['first-task'].kind !== 'done',
    projectId,
  };
}

export function missingText(step: StepKey | null): string | null {
  switch (step) {
    case 'machine':
      return 'no machine has connected yet';
    case 'project':
      return 'no project has a folder yet';
    case 'first-task':
      return 'the first task has not finished yet';
    default:
      return null;
  }
}

export function hasTaskBeyondGuide(
  openTaskIds: readonly string[],
  guideTaskId: string | null,
): boolean {
  return openTaskIds.some((id) => id !== guideTaskId);
}

export function boardWaitsForSetup(facts: {
  readonly setupResolved: boolean;
  readonly setupUnavailable: boolean;
  readonly skipped: boolean;
  readonly several: boolean;
}): boolean {
  return !facts.setupResolved && !facts.setupUnavailable && !facts.skipped && !facts.several;
}
