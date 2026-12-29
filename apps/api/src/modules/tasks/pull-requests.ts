import { randomUUID } from 'node:crypto';

import { MAX_TASK_PRS, MAX_TASK_WATCHES, type PrState } from '@rumo/contract';
import { and, count, eq, sql } from 'drizzle-orm';

import { task, taskPr } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { getTask, lockTask } from './queries.js';
import type { TaskRow } from './types.js';

const touch = (tx: ScopedDatabase, id: string) =>
  tx.update(task).set({ updatedAt: new Date() }).where(eq(task.id, id));

const requireMachineOf = (current: TaskRow, machine: string): void => {
  if (current.machine !== machine)
    throw new ApiError(
      'conflict',
      `the task belongs to ${current.machine ?? 'no machine'}, not to ${machine}`,
    );
};

export const addTaskPr = async (tx: ScopedDatabase, id: string, pr: string): Promise<void> => {
  await lockTask(tx, id);
  const [held] = await tx.select({ n: count() }).from(taskPr).where(eq(taskPr.taskId, id));
  if ((held?.n ?? 0) >= MAX_TASK_PRS)
    throw new ApiError('bad-request', `a task holds at most ${MAX_TASK_PRS} pull requests`);
  await tx.insert(taskPr).values({ id: randomUUID(), taskId: id, pr });
  await touch(tx, id);
};

export const removeTaskPr = async (tx: ScopedDatabase, id: string, prId: string): Promise<void> => {
  await lockTask(tx, id);
  const removed = await tx
    .delete(taskPr)
    .where(and(eq(taskPr.taskId, id), eq(taskPr.id, prId)))
    .returning({ id: taskPr.id });
  if (removed.length > 0) await touch(tx, id);
};

export const setTaskPrStates = async (
  tx: ScopedDatabase,
  id: string,
  states: {
    prompt?: PrState | undefined;
    prs?: readonly { id: string; state: PrState }[] | undefined;
  },
): Promise<boolean> => {
  await getTask(tx, id);
  let changed = false;
  if (states.prompt !== undefined) {
    const rows = await tx
      .update(task)
      .set({ prState: states.prompt })
      .where(and(eq(task.id, id), sql`${task.prState} is distinct from ${states.prompt}`))
      .returning({ id: task.id });
    if (rows.length > 0) changed = true;
  }
  for (const { id: prId, state } of states.prs ?? []) {
    const rows = await tx
      .update(taskPr)
      .set({ state })
      .where(
        and(
          eq(taskPr.taskId, id),
          eq(taskPr.id, prId),
          sql`${taskPr.state} is distinct from ${state}`,
        ),
      )
      .returning({ id: taskPr.id });
    if (rows.length > 0) changed = true;
  }
  return changed;
};

export const setTaskWatches = async (
  tx: ScopedDatabase,
  id: string,
  watches: string | null,
  machine: string,
): Promise<boolean> => {
  const current = await lockTask(tx, id);
  requireMachineOf(current, machine);
  if (current.watches === watches) return false;
  await tx.update(task).set({ watches }).where(eq(task.id, id));
  return true;
};

export const ackWatchStops = async (
  tx: ScopedDatabase,
  id: string,
  ids: readonly string[],
  machine: string,
): Promise<boolean> => {
  const current = await lockTask(tx, id);
  requireMachineOf(current, machine);
  const watchStops = current.watchStops.filter((stop) => !ids.includes(stop));
  if (watchStops.length === current.watchStops.length) return false;
  await tx.update(task).set({ watchStops }).where(eq(task.id, id));
  return true;
};

export const stopTaskWatch = async (
  tx: ScopedDatabase,
  id: string,
  watchId: string,
): Promise<TaskRow> => {
  const current = await lockTask(tx, id);
  if (current.machine === null)
    throw new ApiError('conflict', 'the task has no machine that runs watches');
  if (current.status === 'done' || current.closed)
    throw new ApiError('conflict', 'the task is done or closed');
  if (current.watchStops.includes(watchId)) return current;
  if (current.watchStops.length >= MAX_TASK_WATCHES)
    throw new ApiError(
      'bad-request',
      `${MAX_TASK_WATCHES} stop requests already wait for the machine`,
    );
  const [row] = await tx
    .update(task)
    .set({ watchStops: [...current.watchStops, watchId] })
    .where(eq(task.id, id))
    .returning();
  return row!;
};
