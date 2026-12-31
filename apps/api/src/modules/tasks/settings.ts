import { sameEngine, type NoteText, type Priority } from '@rumo/contract';
import { and, asc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';

import { directory, note, project, task } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { addNote } from './notes.js';
import { edgePosition } from './positions.js';
import { lockTask } from './queries.js';
import { recordServerEvent } from './server-events.js';
import { transitionTask } from './transition.js';
import type { Actor, TaskRow, TaskValues } from './types.js';
import { markTaskDone } from './user-actions.js';

export interface TaskSettings {
  priority?: Priority | undefined;
  engine?: string | null | undefined;
  model?: string | null | undefined;
  effort?: TaskRow['effort'] | undefined;
  lane?: string | null | undefined;
  autoDone?: boolean | undefined;
  startsFollowUps?: boolean | undefined;
  icon?: string | null | undefined;
  labels?: string | null | undefined;
  place?: { directoryId: string; machine?: string | undefined } | null | undefined;
  title?: string | undefined;
}

const hasStarted = (current: TaskRow): boolean =>
  current.lastActiveAt !== null || current.sessionId !== null;

const directoryIn = async (
  tx: ScopedDatabase,
  projectId: string,
  directoryId: string,
): Promise<{ machineId: string }> => {
  const [row] = await tx
    .select({ machineId: directory.machineId })
    .from(directory)
    .where(and(eq(directory.id, directoryId), eq(directory.projectId, projectId)));
  if (!row) throw new ApiError('not-found', 'no such directory in the project');
  return row;
};

const placement = (machine: string | null, directoryId: string | null): TaskValues => ({
  machine,
  directoryId,
  legacyDirectory: null,
  legacyHomeWorkdir: null,
  sessionId: null,
  next: 'fresh',
  pausedAt: null,
  wokenAt: null,
  watches: null,
  watchStops: [],
});

const rewritePrompt = async (
  tx: ScopedDatabase,
  id: string,
  edit: { title: string; input: string; previous: NoteText },
  actor: Actor,
): Promise<TaskRow> => {
  await addNote(tx, id, {
    author: 'user',
    kind: 'event',
    body: edit.previous.body,
    preview: edit.previous.preview ?? null,
    by: actor.by,
    via: actor.via,
  });
  const [row] = await tx
    .update(task)
    .set({ title: edit.title, input: edit.input, updatedAt: new Date() })
    .where(eq(task.id, id))
    .returning();
  return row!;
};

export const editPrompt = async (
  tx: ScopedDatabase,
  id: string,
  edit: { title: string; input: string; previous: NoteText },
  actor: Actor,
): Promise<TaskRow> => {
  const current = await lockTask(tx, id);
  if (current.createdBy !== 'user' || current.proposed)
    throw new ApiError('forbidden', 'only a task you created has a prompt you can edit');
  if (current.scheduleId !== null)
    throw new ApiError(
      'conflict',
      'a scheduled occurrence takes its prompt from its schedule: edit the schedule',
    );
  if (hasStarted(current))
    throw new ApiError(
      'conflict',
      'the task has started: its prompt is in its thread now, reply instead',
    );
  if (current.closed || (current.status !== 'todo' && current.status !== 'backlog'))
    throw new ApiError(
      'conflict',
      'the prompt can only be edited while the task waits in todo or backlog',
    );
  return rewritePrompt(tx, id, edit, actor);
};

export const applyPolish = async (
  tx: ScopedDatabase,
  input: { id: string; polishId: string; title: string; input: string; previous: NoteText },
  actor: Actor,
  touched: Set<string>,
): Promise<TaskRow> => {
  const current = await lockTask(tx, input.id);
  if (current.createdBy !== 'user' || current.proposed)
    throw new ApiError('forbidden', 'only a task you created has a prompt you can polish');
  if (current.scheduleId !== null)
    throw new ApiError(
      'conflict',
      'a scheduled occurrence takes its prompt from its schedule: edit the schedule',
    );
  if (current.closed || (current.status !== 'backlog' && current.status !== 'needs-me'))
    throw new ApiError(
      'conflict',
      'a polished prompt can only be applied while the task waits in backlog or needs-me',
    );
  const [polish] = await tx
    .select({ taskId: note.taskId })
    .from(note)
    .where(and(eq(note.id, input.polishId), eq(note.kind, 'polish'), eq(note.author, 'agent')));
  if (!polish) throw new ApiError('not-found', 'no such polished prompt');
  const writer = await lockTask(tx, polish.taskId);
  if (writer.parentId !== current.id)
    throw new ApiError('bad-request', 'the polished prompt is not from a follow-up of this task');
  if (writer.status !== 'running' && writer.status !== 'done' && !writer.closed) {
    await markTaskDone(tx, writer.id, actor);
    touched.add(writer.projectId);
  }
  return rewritePrompt(tx, current.id, input, actor);
};

const startProposal = async (
  tx: ScopedDatabase,
  proposal: TaskRow,
  actor: Actor,
): Promise<void> => {
  await transitionTask(tx, proposal, {
    to: 'todo',
    by: 'user',
    start: { as: 'agent' },
    set: { autoDone: true },
  });
  await recordServerEvent(
    tx,
    proposal.id,
    { type: 'moved', from: proposal.status, to: 'todo' },
    actor.by,
  );
  await recordServerEvent(
    tx,
    proposal.parentId!,
    { type: 'follow-up-started', id: proposal.id },
    actor.by,
  );
};

const setFollowUpStart = async (
  tx: ScopedDatabase,
  current: TaskRow,
  on: boolean,
  actor: Actor,
  touched: Set<string>,
): Promise<void> => {
  const descent = sql`${task.id} in (
    with recursive walk(id) as (
      select t.id from task t where t.parent_id = ${current.id}
      union
      select t.id from task t join walk on t.parent_id = walk.id
    )
    select id from walk
  )`;
  await tx.update(task).set({ startsFollowUps: on }).where(eq(task.id, current.id));
  const write = (rows: SQL | undefined) =>
    tx
      .update(task)
      .set({ startsFollowUps: on })
      .where(rows)
      .returning({ id: task.id, projectId: task.projectId });
  const below = await write(descent);
  // A follow-up committed while a write waited on its parent's lock shows only to a later statement.
  let missed: typeof below;
  do {
    missed = await write(and(descent, ne(task.startsFollowUps, on)));
    below.push(...missed);
  } while (missed.length > 0);
  touched.add(current.projectId);
  for (const row of below) touched.add(row.projectId);
  if (!on || below.length === 0) return;
  const waiting = await tx
    .select()
    .from(task)
    .where(
      and(
        inArray(
          task.id,
          below.map((row) => row.id).filter((id) => id !== current.id),
        ),
        eq(task.proposed, true),
        eq(task.closed, false),
        eq(task.status, 'backlog'),
      ),
    )
    .orderBy(asc(task.createdAt), asc(task.id))
    .for('update');
  for (const proposal of waiting) await startProposal(tx, proposal, actor);
};

export const configureTask = async (
  tx: ScopedDatabase,
  id: string,
  settings: TaskSettings,
  actor: Actor,
  touched: Set<string> = new Set(),
): Promise<TaskRow> => {
  const current = await lockTask(tx, id);
  const { priority, engine, model, effort, lane, autoDone, icon, labels, place, title } = settings;
  const { startsFollowUps } = settings;
  if (title !== undefined && current.scheduleId !== null)
    throw new ApiError('conflict', 'a scheduled occurrence takes its title from its schedule');
  if (lane !== undefined && current.status === 'running')
    throw new ApiError('conflict', 'the task is running: it keeps its lane until its next start');
  const set: TaskValues = {};
  if (place !== undefined) {
    if (current.status === 'running' || current.status === 'waiting')
      throw new ApiError('conflict', `the task is ${current.status}: stop it first, then move it`);
    if (place === null) Object.assign(set, placement(null, null));
    else {
      const found = await directoryIn(tx, current.projectId, place.directoryId);
      if (place.machine !== undefined && place.machine !== found.machineId)
        throw new ApiError('bad-request', 'the directory lives on another machine');
      Object.assign(set, placement(found.machineId, place.directoryId));
    }
  }
  if (engine !== undefined) {
    if (!sameEngine(engine, current.engine)) {
      if (current.status === 'running' || current.status === 'waiting')
        throw new ApiError(
          'conflict',
          `the task is ${current.status}: stop it first, then change its engine`,
        );
      const resumesOwnSession = current.next === 'resume' && current.sessionId !== null;
      if (current.forkOf !== null && !resumesOwnSession)
        throw new ApiError(
          'conflict',
          "the task is a fork that continues its parent's session: a fork runs on its parent's engine",
        );
      if (current.sessionId !== null) Object.assign(set, { sessionId: null, next: 'fresh' });
    }
    set.engine = engine;
  }
  if (model !== undefined) set.model = model;
  if (effort !== undefined) set.effort = effort;
  if (lane !== undefined) set.requestedLane = lane;
  if (autoDone !== undefined) set.autoDone = autoDone;
  if (icon !== undefined) set.icon = icon;
  if (labels !== undefined) set.labels = labels;
  if (title !== undefined) set.title = title;
  const priorityChanged = priority !== undefined && priority !== current.priority;
  if (priorityChanged) {
    await recordServerEvent(
      tx,
      id,
      { type: 'priority', from: current.priority, to: priority },
      actor.by,
    );
    set.priority = priority;
  }
  if (startsFollowUps !== undefined)
    await setFollowUpStart(tx, current, startsFollowUps, actor, touched);
  return transitionTask(tx, current, {
    place: priorityChanged ? 'bottom' : undefined,
    by: 'user',
    set,
  });
};

export const setTaskProject = async (
  tx: ScopedDatabase,
  id: string,
  target: { projectId: string; directoryId: string | null },
): Promise<TaskRow> => {
  const current = await lockTask(tx, id);
  if (current.status === 'running' || current.status === 'waiting')
    throw new ApiError('conflict', `the task is ${current.status}: stop it first, then move it`);
  if (current.scheduleId !== null)
    throw new ApiError('conflict', 'a scheduled occurrence stays in the project of its schedule');
  const [destination] = await tx
    .select({ id: project.id, archivedAt: project.archivedAt })
    .from(project)
    .where(eq(project.id, target.projectId));
  if (!destination) throw new ApiError('not-found', 'no such project');
  if (destination.archivedAt !== null) throw new ApiError('conflict', 'the project is archived');
  const machine =
    target.directoryId === null
      ? null
      : (await directoryIn(tx, target.projectId, target.directoryId)).machineId;
  return transitionTask(tx, current, {
    by: 'user',
    set: {
      ...placement(machine, target.directoryId),
      projectId: target.projectId,
      ...(target.projectId === current.projectId ? {} : { epicId: null }),
      position: await edgePosition(tx, target.projectId, current.status, 'bottom'),
    },
  });
};
