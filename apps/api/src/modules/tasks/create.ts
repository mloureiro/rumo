import { runsClaudeCode } from '@rumo/contract';
import { and, eq } from 'drizzle-orm';

import { directory, epic, project, task } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { setWaitsFor } from '../dependencies/set-waits-for.js';
import { edgePosition } from './positions.js';
import { getTask, lockTask } from './queries.js';
import { repeatOf } from './repeat.js';
import { filledRunSettings } from './run-defaults.js';
import { recordServerEvent } from './server-events.js';
import type { NewTask, NewTaskExtras, RunProof, TaskRow } from './types.js';

const DEFAULT_PRIORITY = 'normal';

export const resolveProject = async (
  tx: ScopedDatabase,
  projectId: string | undefined,
  allowArchived = false,
): Promise<string> => {
  const [row] = await tx
    .select({ id: project.id, archivedAt: project.archivedAt })
    .from(project)
    .where(projectId === undefined ? eq(project.isDefault, true) : eq(project.id, projectId));
  if (!row) throw new ApiError('not-found', 'no such project');
  if (!allowArchived && row.archivedAt !== null)
    throw new ApiError('conflict', 'the project is archived');
  return row.id;
};

const resolveMachine = async (
  tx: ScopedDatabase,
  projectId: string,
  draft: NewTask,
): Promise<string | null> => {
  if (draft.directoryId === undefined || draft.directoryId === null) return draft.machine ?? null;
  const [row] = await tx
    .select({ machineId: directory.machineId })
    .from(directory)
    .where(and(eq(directory.id, draft.directoryId), eq(directory.projectId, projectId)));
  if (!row) throw new ApiError('not-found', 'no such directory in the project');
  if (draft.machine !== undefined && draft.machine !== row.machineId)
    throw new ApiError('bad-request', 'the directory lives on another machine');
  return row.machineId;
};

const resolveEpic = async (
  tx: ScopedDatabase,
  projectId: string,
  draft: NewTask,
  parent: TaskRow | undefined,
): Promise<string | null> => {
  if (draft.epicId === undefined)
    return parent !== undefined && parent.projectId === projectId ? parent.epicId : null;
  const [row] = await tx
    .select({ id: epic.id })
    .from(epic)
    .where(and(eq(epic.id, draft.epicId), eq(epic.projectId, projectId)));
  if (!row) throw new ApiError('conflict', 'no such epic in the project');
  return row.id;
};

const startsByItself = (parent: TaskRow | undefined, caller: RunProof | undefined): boolean =>
  parent !== undefined &&
  caller !== undefined &&
  parent.startsFollowUps &&
  parent.status === 'running' &&
  parent.machine === caller.machine &&
  parent.runId === caller.run;

export const createTask = async (
  tx: ScopedDatabase,
  draft: NewTask,
  extras: NewTaskExtras = {},
): Promise<{ task: TaskRow; created: boolean }> => {
  const byAgent = draft.createdBy === 'agent';
  const read = byAgent ? lockTask : getTask;
  const parent = draft.parentId === undefined ? undefined : await read(tx, draft.parentId);
  const started = byAgent && startsByItself(parent, extras.caller);
  const proposed = byAgent && !started;
  const agentStatus = started ? 'todo' : 'backlog';
  const status = byAgent ? agentStatus : (draft.status ?? 'todo');
  if (draft.notBefore !== undefined && status !== 'todo')
    throw new ApiError('bad-request', 'only a task in todo can have a start time');
  const projectId = await resolveProject(tx, draft.projectId, extras.scheduleId !== undefined);
  const epicId = await resolveEpic(tx, projectId, draft, parent);
  const placed = await resolveMachine(tx, projectId, draft);
  const machine = proposed ? null : placed;
  const copiesAnother = extras.scheduleId !== undefined || extras.forkOf !== undefined;
  const inherited = byAgent && parent !== undefined ? parent.engine : null;
  const engine = draft.engine === undefined ? inherited : draft.engine;
  const run =
    copiesAnother || !runsClaudeCode(engine)
      ? { model: draft.model ?? null, effort: draft.effort ?? null }
      : await filledRunSettings(tx, projectId, draft);
  const [row] = await tx
    .insert(task)
    .values({
      id: draft.id,
      title: draft.title,
      input: draft.input,
      status,
      priority: draft.priority ?? parent?.priority ?? DEFAULT_PRIORITY,
      engine,
      model: run.model,
      effort: run.effort,
      requestedLane: draft.lane ?? null,
      autoDone: started || (draft.autoDone ?? false),
      startsFollowUps: (byAgent ? started : draft.startsFollowUps) ?? false,
      position: await edgePosition(tx, projectId, status, extras.place ?? 'bottom'),
      machine,
      projectId,
      epicId,
      directoryId: draft.directoryId ?? null,
      legacyDirectory: draft.legacyDirectory ?? null,
      legacyHomeWorkdir: draft.legacyDirectory ?? null,
      agent: draft.agent ?? null,
      icon: draft.icon ?? null,
      labels: draft.labels ?? null,
      head: draft.head ?? null,
      notBefore: draft.notBefore ?? null,
      dedupeKey: draft.dedupeKey ?? null,
      parentId: draft.parentId ?? null,
      createdBy: draft.createdBy ?? 'user',
      scheduleId: extras.scheduleId ?? null,
      forkOf: extras.forkOf ?? null,
      proposed,
    })
    .onConflictDoNothing()
    .returning();
  if (row) {
    if (draft.waitsFor !== undefined && draft.waitsFor.length > 0)
      await setWaitsFor(tx, row.id, draft.waitsFor);
    if (started)
      await recordServerEvent(
        tx,
        parent!.id,
        { type: 'follow-up-started', id: row.id },
        extras.caller!.machine,
      );
    return { task: row, created: true };
  }
  const existing = await repeatOf(tx, draft, extras);
  if (!existing) throw new ApiError('conflict', 'that task id is already taken');
  return { task: existing, created: false };
};
