import type { UiTaskDetail } from '@rumo/contract';
import { asc, eq } from 'drizzle-orm';

import { note, task } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';
import { dependenciesOf } from '../dependencies/queries.js';
import { toThreadNote } from './notes.js';
import { presentUiTasks } from './present.js';
import { getTask } from './queries.js';

export const taskDetail = async (
  tx: ScopedDatabase,
  id: string,
  options: { withEpic?: boolean; withWaitsFor?: boolean; withFollowUpStart?: boolean } = {},
): Promise<UiTaskDetail> => {
  const current = await getTask(tx, id);
  const followUps = await tx
    .select()
    .from(task)
    .where(eq(task.parentId, id))
    .orderBy(asc(task.createdAt), asc(task.id));
  const parent = current.parentId === null ? undefined : await getTask(tx, current.parentId);
  const thread = await tx
    .select()
    .from(note)
    .where(eq(note.taskId, id))
    .orderBy(asc(note.createdAt), asc(note.id));
  const shown = await presentUiTasks(tx, [
    current,
    ...(parent === undefined ? [] : [parent]),
    ...followUps,
  ]);
  const firstFollowUp = parent === undefined ? 1 : 2;
  const blockers =
    options.withWaitsFor === true
      ? await presentUiTasks(tx, await dependenciesOf(tx, id))
      : undefined;
  return {
    task: shown[0]!,
    thread: thread.map(toThreadNote),
    followUps: shown.slice(firstFollowUp),
    parent: parent === undefined ? null : shown[1]!,
    ...(options.withEpic === true ? { epicId: current.epicId } : {}),
    ...(blockers === undefined ? {} : { waitsFor: blockers }),
    ...(options.withFollowUpStart === true ? { startsFollowUps: current.startsFollowUps } : {}),
  };
};
