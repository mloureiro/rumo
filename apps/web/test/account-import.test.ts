import type { BoardExportRecord } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { importExportedRows, type AccountExport } from '../src/keys/account-import.js';
import type { ImportProgressReport } from '../src/keys/import-progress.js';
import type { ServerClient } from '../src/transport/client.js';
import { accountRecord, noteRecord, taskRecord } from './account-rows.js';
import { json } from './fake-board.js';
import { GOLDEN } from './key-board.js';

const clientAnswering = (): ServerClient => ({
  transport: undefined as never,
  request: async () => json(200, { inserted: 1, existing: 0, invalid: 0, orphaned: 0 }),
});

const exportOf = (records: readonly unknown[]): AccountExport => ({
  setup: GOLDEN.setup,
  records: records as readonly BoardExportRecord[],
});

describe('importExportedRows() progress', () => {
  it('[web-075] reports each request before it is sent and leaves the totals as they were', async () => {
    const seen: ImportProgressReport[] = [];
    const totals = await importExportedRows(
      clientAnswering(),
      exportOf([accountRecord('project'), taskRecord('task-a', { epicId: null })]),
      (progress) => seen.push(progress),
    );
    expect(seen).toEqual([
      { stage: 'project', sent: 0, total: 2 },
      { stage: 'task', sent: 1, total: 2 },
    ]);
    expect(totals).toEqual({ inserted: 2, existing: 0, invalid: 0, orphaned: 0 });
  });

  it('[web-075] reports the second task pass with the first pass count and leaves it out of the totals', async () => {
    const seen: ImportProgressReport[] = [];
    const totals = await importExportedRows(
      clientAnswering(),
      exportOf([
        accountRecord('project'),
        taskRecord('task-a', { epicId: null, openQuestionNoteId: 'note-a' }),
      ]),
      (progress) => seen.push(progress),
    );
    expect(seen.map((progress) => progress.stage)).toEqual(['project', 'task', 'open-questions']);
    expect(seen[2]).toEqual({ stage: 'open-questions', sent: 2, total: 2 });
    expect(totals.inserted).toBe(2);
  });

  it('[web-075] does not count the second task pass in the progress of the tables sent after it', async () => {
    const seen: ImportProgressReport[] = [];
    await importExportedRows(
      clientAnswering(),
      exportOf([
        accountRecord('project'),
        taskRecord('task-a', { epicId: null, openQuestionNoteId: 'note-a' }),
        noteRecord('note-a', 'task-a'),
        { owner: 'owner', table: 'task_pr', row: { taskId: 'task-a' } },
      ]),
      (progress) => seen.push(progress),
    );
    expect(seen).toEqual([
      { stage: 'project', sent: 0, total: 4 },
      { stage: 'task', sent: 1, total: 4 },
      { stage: 'note', sent: 2, total: 4 },
      { stage: 'open-questions', sent: 3, total: 4 },
      { stage: 'task_pr', sent: 3, total: 4 },
    ]);
  });
});
