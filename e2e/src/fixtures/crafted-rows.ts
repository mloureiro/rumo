import { parseBoardExportLine, type BoardExportRecord } from '@rumo/contract';
import { bindings } from '@rumo/sealing';

import type { UnlockedKey } from './keys.js';

const CREATED = '2026-01-01T00:00:00.000Z';

function validated(owner: string, table: 'task' | 'note', row: unknown): Record<string, unknown> {
  const parsed = parseBoardExportLine(JSON.stringify({ owner, table, row }), 1);
  return (parsed as BoardExportRecord).row as Record<string, unknown>;
}

export async function craftedTask(
  key: UnlockedKey,
  input: {
    readonly id: string;
    readonly projectId: string;
    readonly parentId?: string;
    readonly openQuestionNoteId?: string;
  },
): Promise<Record<string, unknown>> {
  const { id } = input;
  return validated(key.owner, 'task', {
    id,
    title: await key.seal(bindings.title({ task: id }), `crafted ${id}`),
    input: await key.seal(bindings.input({ origin: { task: id }, creator: 'user' }), `do ${id}`),
    status: input.openQuestionNoteId === undefined ? 'backlog' : 'needs-me',
    priority: 'normal',
    model: null,
    effort: null,
    requestedLane: null,
    autoDone: false,
    movedBy: null,
    position: 0,
    closed: false,
    closedAt: null,
    machine: null,
    sessionId: null,
    projectId: input.projectId,
    directoryId: null,
    legacyDirectory: null,
    legacyHomeWorkdir: null,
    agent: null,
    icon: null,
    labels: null,
    watches: null,
    watchStops: [],
    prState: null,
    next: 'fresh',
    lane: null,
    borrowed: false,
    lastActiveAt: null,
    pausedAt: null,
    notBefore: null,
    wakeAt: null,
    waitCheck: false,
    wokenAt: null,
    head: null,
    openQuestionNoteId: input.openQuestionNoteId ?? null,
    dedupeKey: null,
    parentId: input.parentId ?? null,
    createdBy: 'user',
    scheduleId: null,
    forkOf: null,
    occurrenceFinishedAt: null,
    proposed: false,
    createdAt: CREATED,
    updatedAt: CREATED,
  });
}

export async function craftedQuestionNote(
  key: UnlockedKey,
  input: { readonly id: string; readonly taskId: string },
): Promise<Record<string, unknown>> {
  return validated(key.owner, 'note', {
    id: input.id,
    taskId: input.taskId,
    author: 'agent',
    kind: 'question',
    body: await key.seal(
      bindings.note({
        field: 'note.body',
        taskId: input.taskId,
        author: 'agent',
        kind: 'question',
      }),
      'which one?',
    ),
    preview: null,
    suggestion: null,
    questions: null,
    answers: null,
    questionNoteId: null,
    by: null,
    queued: false,
    deliveredAt: null,
    createdAt: CREATED,
  });
}
