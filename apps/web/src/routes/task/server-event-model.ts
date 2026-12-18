import { PRIORITIES, TASK_STATUSES, type Priority, type TaskStatus } from '@rumo/contract';

export type ServerEvent =
  | { readonly type: 'moved'; readonly from: TaskStatus; readonly to: TaskStatus }
  | { readonly type: 'priority'; readonly from: Priority; readonly to: Priority };

const oneOf = (values: readonly string[]): string => `(${values.join('|')})`;

const MOVED = new RegExp(`^Moved from ${oneOf(TASK_STATUSES)} to ${oneOf(TASK_STATUSES)}[.]$`, 'u');
const PRIORITY_CHANGED = new RegExp(
  `^Priority ${oneOf(PRIORITIES)} → ${oneOf(PRIORITIES)}[.]$`,
  'u',
);

export function parseServerEvent(body: string): ServerEvent | null {
  const moved = MOVED.exec(body);
  const fromStatus = TASK_STATUSES.find((status) => status === moved?.[1]);
  const toStatus = TASK_STATUSES.find((status) => status === moved?.[2]);
  if (fromStatus !== undefined && toStatus !== undefined) {
    return { type: 'moved', from: fromStatus, to: toStatus };
  }
  const changed = PRIORITY_CHANGED.exec(body);
  const fromPriority = PRIORITIES.find((priority) => priority === changed?.[1]);
  const toPriority = PRIORITIES.find((priority) => priority === changed?.[2]);
  if (fromPriority !== undefined && toPriority !== undefined) {
    return { type: 'priority', from: fromPriority, to: toPriority };
  }
  return null;
}
