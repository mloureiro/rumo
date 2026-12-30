import type { UiTaskListItem } from '@rumo/contract';

import type { ReportedStop, WorkerStop } from './worker-stop.js';

export type PinnedTask = Pick<
  UiTaskListItem,
  'status' | 'closed' | 'machine' | 'directoryId' | 'legacyDirectory' | 'next' | 'sessionId'
>;

export interface SeenMachine {
  readonly name: string;
  readonly lastSeenAt: number | null;
  readonly stopped: ReportedStop;
}

export interface OfflineMachine {
  readonly lastSeenAt: number | null;
  readonly stopped: WorkerStop | null;
  readonly running: boolean;
  readonly overPause: boolean;
}

export const isPinned = (task: PinnedTask): boolean =>
  task.machine !== null &&
  (task.directoryId !== null ||
    task.legacyDirectory !== null ||
    (task.next === 'resume' && task.sessionId !== null));

export function offlineMachine(
  task: PinnedTask,
  machines: readonly SeenMachine[],
  onlineWithinSeconds: number | null,
  now: number,
): OfflineMachine | null {
  const running = task.status === 'running';
  const startable = (task.status === 'todo' || task.status === 'backlog') && isPinned(task);
  if (task.closed || !(running || startable)) return null;
  const machine = machines.find((candidate) => candidate.name === task.machine);
  if (machine === undefined) return null;
  const stopped = machine.stopped ?? null;
  const silent =
    onlineWithinSeconds !== null &&
    !(machine.lastSeenAt !== null && now - machine.lastSeenAt <= onlineWithinSeconds * 1000);
  // Silence alone says nothing about a task that is already running.
  if (stopped === null && (running || !silent)) return null;
  return {
    lastSeenAt: machine.lastSeenAt,
    stopped,
    running,
    overPause: machine.stopped !== undefined,
  };
}
