import {
  MAX_PENDING_DIRECTORY_REQUESTS,
  type DirectoryRequestAnswer,
  type DirectoryRequestInput,
  type MachineDirectoryRequest,
  type WireDirectoryRequest,
} from '@rumo/contract';
import { and, asc, count, eq, isNull } from 'drizzle-orm';

import { directory, directoryRequest, machine, project } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';

type RequestRow = typeof directoryRequest.$inferSelect;

const wireOf = (row: RequestRow): WireDirectoryRequest => ({
  id: row.id,
  machine: row.machineId,
  projectId: row.projectId,
  path: row.path,
  state: row.state as WireDirectoryRequest['state'],
  reason: row.reason as WireDirectoryRequest['reason'],
  createdAt: row.createdAt.toISOString(),
});

export const addDirectoryRequest = async (
  tx: ScopedDatabase,
  input: DirectoryRequestInput,
): Promise<void> => {
  const [target] = await tx
    .select({ id: machine.id })
    .from(machine)
    .where(and(eq(machine.id, input.machine), isNull(machine.revokedAt)));
  if (target === undefined) throw new ApiError('not-found', `no machine ${input.machine}`);
  const [home] = await tx
    .select({ archivedAt: project.archivedAt })
    .from(project)
    .where(eq(project.id, input.projectId));
  if (home === undefined) throw new ApiError('not-found', 'no such project');
  if (home.archivedAt !== null) throw new ApiError('conflict', 'the project is archived');

  const [pending] = await tx
    .select({ total: count() })
    .from(directoryRequest)
    .where(eq(directoryRequest.state, 'pending'));
  if ((pending?.total ?? 0) >= MAX_PENDING_DIRECTORY_REQUESTS)
    throw new ApiError('conflict', 'too many directory requests are waiting for a machine');

  const [taken] = await tx
    .select({ id: directory.id })
    .from(directory)
    .where(eq(directory.id, input.id));
  if (taken !== undefined) throw new ApiError('conflict', 'that directory id is taken');
  const written = await tx
    .insert(directoryRequest)
    .values({
      id: input.id,
      machineId: input.machine,
      projectId: input.projectId,
      path: input.path,
      state: 'pending',
    })
    .onConflictDoNothing({ target: [directoryRequest.owner, directoryRequest.id] })
    .returning({ id: directoryRequest.id });
  if (written.length === 0) throw new ApiError('conflict', 'that directory id is taken');
};

export const listDirectoryRequests = async (
  tx: ScopedDatabase,
  projectId: string | undefined,
): Promise<WireDirectoryRequest[]> => {
  if (projectId !== undefined) {
    const [known] = await tx
      .select({ id: project.id })
      .from(project)
      .where(eq(project.id, projectId));
    if (known === undefined) throw new ApiError('not-found', 'no such project');
  }
  const rows = await tx
    .select()
    .from(directoryRequest)
    .where(projectId === undefined ? undefined : eq(directoryRequest.projectId, projectId))
    .orderBy(asc(directoryRequest.createdAt), asc(directoryRequest.id));
  return rows.map(wireOf);
};

export const dismissDirectoryRequest = async (tx: ScopedDatabase, id: string): Promise<void> => {
  const removed = await tx
    .delete(directoryRequest)
    .where(eq(directoryRequest.id, id))
    .returning({ id: directoryRequest.id });
  if (removed.length === 0) throw new ApiError('not-found', 'no such directory request');
};

export const pendingDirectoryRequests = async (
  tx: ScopedDatabase,
  machineId: string,
): Promise<MachineDirectoryRequest[]> => {
  const rows = await tx
    .select()
    .from(directoryRequest)
    .where(and(eq(directoryRequest.machineId, machineId), eq(directoryRequest.state, 'pending')))
    .orderBy(asc(directoryRequest.createdAt), asc(directoryRequest.id));
  return rows.map((row) => ({ id: row.id, projectId: row.projectId, path: row.path }));
};

export const answerDirectoryRequest = async (
  tx: ScopedDatabase,
  machineId: string,
  answer: DirectoryRequestAnswer,
): Promise<void> => {
  const own = and(
    eq(directoryRequest.id, answer.id),
    eq(directoryRequest.machineId, machineId),
    eq(directoryRequest.state, 'pending'),
  );
  const settled =
    answer.outcome === 'added'
      ? await tx.delete(directoryRequest).where(own).returning({ id: directoryRequest.id })
      : await tx
          .update(directoryRequest)
          .set({ state: 'refused', reason: answer.reason })
          .where(own)
          .returning({ id: directoryRequest.id });
  if (settled.length === 0) throw new ApiError('not-found', 'no such pending directory request');
};

export const clearMachineRequests = async (
  tx: ScopedDatabase,
  machineId: string,
): Promise<void> => {
  await tx.delete(directoryRequest).where(eq(directoryRequest.machineId, machineId));
};
