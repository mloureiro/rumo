import type { UiTaskListItem } from '@rumo/contract';

import { parseTime } from '../../time/format.js';
import type { ReportedStop, WorkerStop } from './worker-stop.js';

export type PinnedTask = Pick<
  UiTaskListItem,
  | 'status'
  | 'closed'
  | 'machine'
  | 'directoryId'
  | 'legacyDirectory'
  | 'next'
  | 'sessionId'
  | 'lastActiveAt'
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

const activeSince = (task: PinnedTask, since: number | null): boolean => {
  const activeAt = parseTime(task.lastActiveAt);
  return activeAt !== null && since !== null && activeAt > since;
};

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
  // A stopped worker leaves its runs going, so activity since the stop means this one still is.
  if (running && stopped !== null && activeSince(task, stopped.since)) return null;
  return {
    lastSeenAt: machine.lastSeenAt,
    stopped,
    running,
    overPause: machine.stopped !== undefined,
  };
}
