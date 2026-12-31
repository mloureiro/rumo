import type { UiTaskListItem, WireTask, WireTaskPr } from '@rumo/contract';
import { and, asc, desc, eq, inArray, ne, notInArray, notLike, or, sql } from 'drizzle-orm';

import { note, taskPr, transcriptEvent, transcriptRun } from '../../db/schema/index.js';
import type { ScopedDatabase } from '../database/index.js';
import { unmetOf } from '../dependencies/queries.js';
import { isTakeBack, QUIET_EVENT_PATTERNS, RUN_MOVE_BODIES } from './server-events.js';
import type { TaskRow } from './types.js';
import { toUiTask, toWireTask } from './wire.js';

type UiTask = ReturnType<typeof toUiTask>;

export const leaveOutInput = <T extends { input?: string | undefined }>(
  items: readonly T[],
  leave: boolean,
): (Omit<T, 'input'> & { input?: string | undefined })[] =>
  items.map((item) => {
    const copy: Omit<T, 'input'> & { input?: string | undefined } = { ...item };
    if (leave) delete copy.input;
    return copy;
  });

const prsOf = async (
  tx: ScopedDatabase,
  rows: readonly TaskRow[],
): Promise<Map<string, WireTaskPr[]>> => {
  const grouped = new Map<string, WireTaskPr[]>();
  if (rows.length === 0) return grouped;
  const found = await tx
    .select()
    .from(taskPr)
    .where(
      inArray(
        taskPr.taskId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(taskPr.createdAt), asc(taskPr.id));
  for (const pr of found)
    grouped.set(pr.taskId, [
      ...(grouped.get(pr.taskId) ?? []),
      { id: pr.id, pr: pr.pr, state: pr.state },
    ]);
  return grouped;
};

type RunContext = NonNullable<UiTaskListItem['context']>;

const contextsOf = async (
  tx: ScopedDatabase,
  rows: readonly TaskRow[],
): Promise<Map<string, RunContext>> => {
  const found = new Map<string, RunContext>();
  const newest = await tx
    .selectDistinctOn([transcriptRun.taskId], {
      taskId: transcriptRun.taskId,
      runId: transcriptRun.id,
    })
    .from(transcriptRun)
    .where(
      inArray(
        transcriptRun.taskId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(transcriptRun.taskId, desc(transcriptRun.startedAt));
  if (newest.length === 0) return found;
  const latest = await tx
    .selectDistinctOn([transcriptEvent.runId], {
      runId: transcriptEvent.runId,
      seq: transcriptEvent.seq,
      at: transcriptEvent.at,
      data: transcriptEvent.data,
    })
    .from(transcriptEvent)
    .where(
      and(
        eq(transcriptEvent.kind, 'context'),
        inArray(
          transcriptEvent.runId,
          newest.map((run) => run.runId),
        ),
      ),
    )
    .orderBy(transcriptEvent.runId, desc(transcriptEvent.seq));
  const byRun = new Map(latest.map((event) => [event.runId, event]));
  for (const run of newest) {
    const event = byRun.get(run.runId);
    if (event !== undefined)
      found.set(run.taskId, {
        at: event.at.toISOString(),
        runId: event.runId,
        seq: event.seq,
        data: event.data,
      });
  }
  return found;
};

export const withEngines = <T extends { id: string }>(
  items: readonly T[],
  rows: readonly Pick<TaskRow, 'id' | 'engine'>[],
): (T & { engine: string | null })[] => {
  const engines = new Map(rows.map((row) => [row.id, row.engine]));
  return items.map((item) => ({ ...item, engine: engines.get(item.id) ?? null }));
};

export const presentWireTasks = async (
  tx: ScopedDatabase,
  rows: readonly TaskRow[],
): Promise<WireTask[]> => {
  const prs = await prsOf(tx, rows);
  const blocked = await unmetOf(
    tx,
    rows.filter((row) => row.status === 'todo').map((row) => row.id),
  );
  return rows.map((row) => ({
    ...toWireTask(row, prs.get(row.id)),
    ...(blocked.has(row.id) ? { held: true as const } : {}),
  }));
};

export const presentUiTasks = async (
  tx: ScopedDatabase,
  rows: readonly TaskRow[],
): Promise<UiTask[]> => {
  const prs = await prsOf(tx, rows);
  return rows.map((row) => toUiTask(row, prs.get(row.id)));
};

const noteColumns = {
  taskId: note.taskId,
  createdAt: note.createdAt,
  preview: note.preview,
  author: note.author,
  kind: note.kind,
  serverText: sql<string | null>`case when ${note.author} = 'server' then ${note.body} end`,
};

const lastNotesOf = async (tx: ScopedDatabase, rows: readonly TaskRow[]) => {
  const latest = await tx
    .selectDistinctOn([note.taskId], noteColumns)
    .from(note)
    .where(
      and(
        inArray(
          note.taskId,
          rows.map((row) => row.id),
        ),
        notInArray(note.body, RUN_MOVE_BODIES),
      ),
    )
    .orderBy(note.taskId, desc(note.createdAt));
  const byTask = new Map(latest.map((row) => [row.taskId, row]));

  const hidden = rows.filter((row) => {
    if (row.status !== 'needs-me' || row.closed) return false;
    const author = byTask.get(row.id)?.author;
    return row.openQuestionNoteId !== null || author === 'user' || author === 'server';
  });
  if (hidden.length === 0) return byTask;

  const questionIds = hidden.flatMap((row) => row.openQuestionNoteId ?? []);
  const unaskedIds = hidden.filter((row) => row.openQuestionNoteId === null).map((row) => row.id);
  const picked = await tx
    .selectDistinctOn([note.taskId], noteColumns)
    .from(note)
    .where(
      or(
        inArray(note.id, questionIds),
        and(
          inArray(note.taskId, unaskedIds),
          ne(note.author, 'user'),
          ne(note.kind, 'question'),
          or(
            ne(note.author, 'server'),
            and(...QUIET_EVENT_PATTERNS.map((pattern) => notLike(note.body, pattern))),
          ),
        ),
      ),
    )
    .orderBy(note.taskId, desc(note.createdAt));
  for (const found of picked)
    if (found.serverText === null || isTakeBack(found.serverText)) byTask.set(found.taskId, found);
  return byTask;
};

export const presentListItems = async (
  tx: ScopedDatabase,
  rows: readonly TaskRow[],
  options: {
    withProposalSeen?: boolean;
    withEpic?: boolean;
    withWaitsFor?: boolean;
    withServerNote?: boolean;
  } = {},
): Promise<UiTaskListItem[]> => {
  const tasks = await presentUiTasks(tx, rows);
  if (rows.length === 0) return [];
  const unmet =
    options.withWaitsFor === true
      ? await unmetOf(
          tx,
          rows.map((row) => row.id),
        )
      : new Map<string, string[]>();
  const byTask = await lastNotesOf(tx, rows);
  const contexts = await contextsOf(tx, rows);
  const seenAt = new Map(rows.map((row) => [row.id, row.proposalSeenAt?.toISOString() ?? null]));
  const epicIds = new Map(rows.map((row) => [row.id, row.epicId]));
  return tasks.map((entry) => {
    const last = byTask.get(entry.id);
    return {
      ...entry,
      ...(options.withProposalSeen === true
        ? { proposalSeenAt: seenAt.get(entry.id) ?? null }
        : {}),
      ...(options.withEpic === true ? { epicId: epicIds.get(entry.id) ?? null } : {}),
      ...(options.withWaitsFor === true ? { waitsFor: unmet.get(entry.id) ?? [] } : {}),
      lastNote:
        last === undefined
          ? null
          : {
              createdAt: last.createdAt.toISOString(),
              preview: last.preview,
              author: last.author,
              kind: last.kind,
              ...(options.withServerNote === true && last.serverText !== null
                ? { serverText: last.serverText }
                : {}),
            },
      context: contexts.get(entry.id) ?? null,
    };
  });
};
