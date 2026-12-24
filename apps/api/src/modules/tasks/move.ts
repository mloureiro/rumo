import { droppedPriority, type TaskStatus } from '@rumo/contract';
import { and, eq, gt, gte, ne, notInArray, or, sql } from 'drizzle-orm';

import { task } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { edgePosition } from './positions.js';
import { RECENT_FIRST_STATUSES, lockTask } from './queries.js';
import { recordServerEvent } from './server-events.js';
import { requireNotIntoWaiting, transitionTask } from './transition.js';
import type { TaskMove, TaskOptions, TaskRow } from './types.js';

const isRecentFirst = (status: TaskStatus): boolean =>
  (RECENT_FIRST_STATUSES as readonly TaskStatus[]).includes(status);

const neighbourOf = async (
  tx: ScopedDatabase,
  current: TaskRow,
  status: TaskStatus,
  id: string | undefined,
) => {
  if (id === undefined) return undefined;
  const [row] = await tx
    .select({
      id: task.id,
      position: task.position,
      priority: task.priority,
      createdAt: task.createdAt,
    })
    .from(task)
    .where(and(eq(task.id, id), eq(task.status, status), ne(task.id, current.id)));
  return row;
};

// Each project numbers its own order, so two neighbours can share a position and only age parts them.
const openGap = (
  tx: ScopedDatabase,
  status: TaskStatus,
  position: number,
  lowerCreatedAt: Date,
  kept: readonly string[],
) =>
  tx
    .update(task)
    .set({ position: sql`${task.position} + 1` })
    .where(
      and(
        eq(task.status, status),
        notInArray(task.id, [...kept]),
        or(
          gt(task.position, position),
          and(eq(task.position, position), gte(task.createdAt, lowerCreatedAt)),
        ),
      ),
    );

export const moveTask = async (
  tx: ScopedDatabase,
  input: TaskMove,
  by: string,
  options: TaskOptions = {},
): Promise<TaskRow> => {
  const current = await lockTask(tx, input.id);
  if (current.status === 'running' && input.status !== 'running')
    throw new ApiError('conflict', 'the task is running: wait until it reports back');
  if (current.status !== 'running' && input.status === 'running')
    throw new ApiError('bad-request', 'only a worker moves a task to running');
  requireNotIntoWaiting(current, input.status);
  const placed = !isRecentFirst(input.status);
  const above = placed ? await neighbourOf(tx, current, input.status, input.afterId) : undefined;
  const below = placed ? await neighbourOf(tx, current, input.status, input.beforeId) : undefined;
  const priority = droppedPriority(current.priority, above?.priority, below?.priority);
  const upper = above?.priority === priority ? above.position : undefined;
  const lower = below?.priority === priority ? below.position : undefined;
  let position: number;
  if (upper !== undefined && lower !== undefined && upper === lower) {
    await openGap(tx, input.status, upper, below!.createdAt, [current.id, above!.id]);
    position = upper + 0.5;
  } else if (upper !== undefined && lower !== undefined) position = (upper + lower) / 2;
  else if (lower !== undefined) position = lower - 1;
  else if (upper !== undefined) position = upper + 1;
  else position = await edgePosition(tx, current.projectId, input.status, 'bottom');
  let start: { as: 'user'; input: string } | undefined;
  if (current.proposed && input.status === 'todo') {
    if (input.startInput === undefined)
      throw new ApiError(
        'bad-request',
        'starting a proposal needs its prompt sealed again as yours',
      );
    start = { as: 'user', input: input.startInput };
  }
  const row = await transitionTask(
    tx,
    current,
    { to: input.status, place: position, by: 'user', set: { priority }, start },
    options,
  );
  if (current.status !== input.status)
    await recordServerEvent(
      tx,
      current.id,
      { type: 'moved', from: current.status, to: input.status },
      by,
    );
  if (current.priority !== priority)
    await recordServerEvent(
      tx,
      current.id,
      { type: 'priority', from: current.priority, to: priority },
      by,
    );
  return row;
};
