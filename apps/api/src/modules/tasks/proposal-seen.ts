import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { task } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';

export const markProposalsSeen = async (
  tx: ScopedDatabase,
  ids: readonly string[],
): Promise<void> => {
  await tx
    .update(task)
    .set({ proposalSeenAt: sql`now()` })
    .where(and(inArray(task.id, [...ids]), eq(task.proposed, true), isNull(task.proposalSeenAt)));
};
