import { DEFAULT_ENGINE, effectiveEngine, NO_DIRECTORY_IN_PROJECT } from '@rumo/contract';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';

import { systemClock } from '../../clock.js';
import { directory, schedule, task } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { unmetOf } from '../dependencies/queries.js';
import { lockTask } from './queries.js';
import { transitionTask } from './transition.js';
import type { TaskOptions, TaskRow, TaskValues } from './types.js';

export const isScheduleFull = async (
  tx: ScopedDatabase,
  scheduleId: string,
  taskId: string,
): Promise<boolean> => {
  const [limited] = await tx
    .select({ maxConcurrent: schedule.maxConcurrent })
    .from(schedule)
    .where(eq(schedule.id, scheduleId))
    .for('update');
  if (limited?.maxConcurrent == null) return false;
  const [underway] = await tx
    .select({ n: count() })
    .from(task)
    .where(
      and(
        eq(task.scheduleId, scheduleId),
        ne(task.id, taskId),
        inArray(task.status, ['running', 'waiting']),
      ),
    );
  return (underway?.n ?? 0) >= limited.maxConcurrent;
};

const refusal = async (
  tx: ScopedDatabase,
  current: TaskRow,
  machine: string,
  now: Date,
  engines: readonly string[],
): Promise<string | undefined> => {
  if (current.status !== 'todo') return `the task is ${current.status}, not todo`;
  if (current.closed) return 'the task is closed';
  if (current.proposed) return 'an agent proposed this task; the user has to start it first';
  if (current.notBefore !== null && current.notBefore.getTime() > now.getTime())
    return 'the task is not due yet';
  if ((await unmetOf(tx, [current.id])).has(current.id)) return 'the task waits for another task';
  if (!engines.includes(effectiveEngine(current.engine)))
    return `the task runs on ${effectiveEngine(current.engine)}, which this machine does not report`;
  const pinnedElsewhere =
    current.machine !== null &&
    current.machine !== machine &&
    (current.directoryId !== null ||
      current.legacyDirectory !== null ||
      (current.next === 'resume' && current.sessionId !== null));
  if (pinnedElsewhere) return `the task is pinned to ${current.machine}`;
  if (current.scheduleId !== null && (await isScheduleFull(tx, current.scheduleId, current.id)))
    return 'the schedule has no free slot';
  return undefined;
};

const pickDirectory = async (
  tx: ScopedDatabase,
  projectId: string,
  machine: string,
): Promise<string> => {
  const held = await tx
    .select({ id: directory.id, lastUsedAt: directory.lastUsedAt })
    .from(directory)
    .where(and(eq(directory.projectId, projectId), eq(directory.machineId, machine)))
    .orderBy(
      sql`${directory.lastUsedAt} desc nulls last`,
      asc(directory.createdAt),
      asc(directory.id),
    );
  const [first] = held;
  if (first !== undefined && (held.length === 1 || first.lastUsedAt !== null)) return first.id;
  throw new ApiError('conflict', NO_DIRECTORY_IN_PROJECT);
};

export const claimTask = async (
  tx: ScopedDatabase,
  id: string,
  machine: string,
  options: TaskOptions = {},
  engines: readonly string[] = [DEFAULT_ENGINE],
): Promise<TaskRow> => {
  const current = await lockTask(tx, id);
  const now = (options.clock ?? systemClock).now();
  const refused = await refusal(tx, current, machine, now, engines);
  if (refused !== undefined) throw new ApiError('conflict', refused);
  const set: TaskValues = { machine };
  if (current.directoryId === null)
    set.directoryId = await pickDirectory(tx, current.projectId, machine);
  const used = set.directoryId ?? current.directoryId;
  if (used !== null && used !== undefined)
    await tx.update(directory).set({ lastUsedAt: now }).where(eq(directory.id, used));
  return transitionTask(tx, current, { to: 'running', by: 'machine', set }, options);
};
