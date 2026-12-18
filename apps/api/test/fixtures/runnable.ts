import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { directory, machine, task } from '../../src/db/schema/index.js';
import type { ScopedDatabase } from '../../src/modules/database/index.js';
import { claimTask as claim } from '../../src/modules/tasks/index.js';
import type { TaskOptions } from '../../src/modules/tasks/types.js';

const SEALED_PATH = `abe1.${'A'.repeat(40)}`;

export const seedDirectoryFor = async (
  tx: ScopedDatabase,
  machineId: string,
  projectId: string,
): Promise<string> => {
  await tx
    .insert(machine)
    .values({ id: machineId, tokenHash: randomUUID().replaceAll('-', '').repeat(2) })
    .onConflictDoNothing();
  const [held] = await tx
    .select({ id: directory.id })
    .from(directory)
    .where(and(eq(directory.machineId, machineId), eq(directory.projectId, projectId)));
  if (held !== undefined) return held.id;
  const id = randomUUID();
  await tx.insert(directory).values({ id, machineId, projectId, path: SEALED_PATH });
  return id;
};

export const claimTask = async (
  tx: ScopedDatabase,
  id: string,
  machineId: string,
  options?: TaskOptions,
) => {
  const [row] = await tx.select({ projectId: task.projectId }).from(task).where(eq(task.id, id));
  if (row !== undefined) await seedDirectoryFor(tx, machineId, row.projectId);
  return claim(tx, id, machineId, options);
};
