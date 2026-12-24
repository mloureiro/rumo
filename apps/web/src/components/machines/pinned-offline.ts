import type { UiTaskListItem } from '@rumo/contract';

export type PinnedTask = Pick<
  UiTaskListItem,
  'status' | 'closed' | 'machine' | 'directoryId' | 'legacyDirectory' | 'next' | 'sessionId'
>;

export interface SeenMachine {
  readonly name: string;
  readonly lastSeenAt: number | null;
}

export interface OfflineMachine {
  readonly lastSeenAt: number | null;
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
  const startable = !task.closed && (task.status === 'todo' || task.status === 'backlog');
  if (!startable || !isPinned(task) || onlineWithinSeconds === null) return null;
  const machine = machines.find((candidate) => candidate.name === task.machine);
  if (machine === undefined) return null;
  const online =
    machine.lastSeenAt !== null && now - machine.lastSeenAt <= onlineWithinSeconds * 1000;
  return online ? null : { lastSeenAt: machine.lastSeenAt };
}
