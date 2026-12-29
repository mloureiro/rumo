import { eq } from 'drizzle-orm';

import { task } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';
import type { NewTask, NewTaskExtras, TaskRow } from './types.js';

export const repeatOf = async (
  tx: ScopedDatabase,
  draft: NewTask,
  extras: NewTaskExtras,
): Promise<TaskRow | undefined> => {
  const [byKey] =
    draft.dedupeKey === undefined
      ? []
      : await tx.select().from(task).where(eq(task.dedupeKey, draft.dedupeKey));
  if (byKey) return byKey;
  const [byId] = await tx.select().from(task).where(eq(task.id, draft.id));
  const sameOrigin =
    byId !== undefined &&
    byId.parentId === (draft.parentId ?? null) &&
    byId.forkOf === (extras.forkOf ?? null) &&
    byId.scheduleId === (extras.scheduleId ?? null);
  return sameOrigin ? byId : undefined;
};
