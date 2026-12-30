import {
  ACCOUNT_TABLES,
  parseBoardExportLine,
  type AccountTable,
  type BoardExportRecord,
} from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { IMPORT_ORDER } from '../src/keys/account-import.js';
import {
  notHeldSentence,
  unofferedFeatures,
  withoutUnknownNullKeys,
} from '../src/keys/account-tables.js';
import { DIRECTORY_ID, EPIC_ID, accountRecord, taskRecord } from './account-rows.js';

const SEEN = '2026-11-25T11:00:00.000Z';

describe('account tables', () => {
  it.each([
    [
      ['epics'],
      'This file holds epics, which this server does not offer. Update the server, then import the file again.',
    ],
    [
      ['epics', 'dependencies'],
      'This file holds epics and task dependencies, which this server does not offer. Update the server, then import the file again.',
    ],
  ] as const)('[web-075] names %j in the refusal sentence', (features, sentence) => {
    expect(notHeldSentence(features)).toBe(sentence);
  });

  const task = (overrides: Record<string, unknown>) =>
    parseBoardExportLine(
      JSON.stringify(taskRecord('task-a', { epicId: null, proposalSeenAt: null, ...overrides })),
      1,
    ) as BoardExportRecord;
  const tables = new Set<AccountTable>(['task']);

  it.each([
    [{ epicId: EPIC_ID }, [], ['epics']],
    [{ proposalSeenAt: SEEN }, [], ['proposal-seen']],
    [{ epicId: EPIC_ID, proposalSeenAt: SEEN }, [], ['proposal-seen', 'epics']],
    [{ epicId: EPIC_ID, proposalSeenAt: SEEN }, ['epics'], ['proposal-seen']],
    [{ epicId: EPIC_ID, proposalSeenAt: SEEN }, ['epics', 'proposal-seen'], []],
    [{}, [], []],
  ] as const)(
    '[web-075] a task with %j on a server offering %j holds %j',
    (row, features, held) => {
      expect(unofferedFeatures(tables, [task(row)], features)).toEqual(held);
    },
  );

  it('[web-075] reports a feature once for a table and a key that both need it', () => {
    expect(
      unofferedFeatures(new Set<AccountTable>(['task', 'epic']), [task({ epicId: EPIC_ID })], []),
    ).toEqual(['epics']);
  });

  it('[web-075] removes a null key the server does not know and keeps the rest of the row', () => {
    const [fitted] = withoutUnknownNullKeys([task({})], []);
    expect(fitted?.row).not.toHaveProperty('epicId');
    expect(fitted?.row).not.toHaveProperty('proposalSeenAt');
    expect(fitted?.row).toMatchObject({ id: 'task-a', openQuestionNoteId: null });
  });

  it('[web-075] leaves the null keys of a server that offers them, and the valued ones', () => {
    const rows = [task({}), task({ epicId: EPIC_ID })];
    const [nulls, valued] = withoutUnknownNullKeys(rows, ['epics', 'proposal-seen']);
    expect(nulls?.row).toHaveProperty('epicId', null);
    expect(nulls?.row).toHaveProperty('proposalSeenAt', null);
    expect(valued?.row).toHaveProperty('epicId', EPIC_ID);
    expect(withoutUnknownNullKeys([task({ epicId: EPIC_ID })], [])[0]?.row).toHaveProperty(
      'epicId',
      EPIC_ID,
    );
  });

  it('[web-458] a follow-up switch that is on needs the feature, and one that is off is left out for a server without it', () => {
    const on = task({ startsFollowUps: true });
    const off = task({ startsFollowUps: false });

    expect(unofferedFeatures(tables, [on], ['epics', 'proposal-seen'])).toEqual([
      'follow-up-start',
    ]);
    expect(unofferedFeatures(tables, [off], [])).toEqual([]);
    expect(withoutUnknownNullKeys([off], [])[0]?.row).not.toHaveProperty('startsFollowUps');
    expect(withoutUnknownNullKeys([off], ['follow-up-start'])[0]?.row).toHaveProperty(
      'startsFollowUps',
      false,
    );
  });

  const directoryRow = (overrides: Record<string, unknown>) => {
    const record = accountRecord('directory');
    return parseBoardExportLine(
      JSON.stringify({ ...record, row: { ...record.row, id: DIRECTORY_ID, ...overrides } }),
      1,
    ) as BoardExportRecord;
  };

  it('requires project directories for a directory row that carries a last use', () => {
    const rows = [directoryRow({ lastUsedAt: SEEN })];
    const directories = new Set<AccountTable>(['directory']);

    expect(unofferedFeatures(directories, rows, [])).toEqual(['project-directories']);
    expect(unofferedFeatures(directories, rows, ['project-directories'])).toEqual([]);
  });

  it('drops a null last use for a server without project directories and keeps a set one', () => {
    const [fitted] = withoutUnknownNullKeys([directoryRow({ lastUsedAt: null })], []);
    const [kept] = withoutUnknownNullKeys([directoryRow({ lastUsedAt: SEEN })], []);

    expect(fitted?.row).not.toHaveProperty('lastUsedAt');
    expect(kept?.row).toHaveProperty('lastUsedAt', SEEN);
  });

  const userRow = (row: Record<string, unknown>) =>
    ({ owner: 'owner', table: 'user', row }) as unknown as BoardExportRecord;
  const projectRow = (row: Record<string, unknown>) =>
    ({ owner: 'owner', table: 'project', row }) as unknown as BoardExportRecord;

  it.each([
    ['the user line', userRow({ defaultModel: 'opus' })],
    ['a project', projectRow({ defaultEffort: 'high' })],
  ])(
    '[web-749] refuses a file with a default on %s for a server without the feature',
    (_line, record) => {
      expect(unofferedFeatures(new Set(), [record], [])).toEqual(['run-defaults']);
      expect(unofferedFeatures(new Set(), [record], ['run-defaults'])).toEqual([]);
    },
  );

  it('[web-749] drops the null defaults of a file for a server without the feature', () => {
    const [fitted] = withoutUnknownNullKeys(
      [projectRow({ id: 'p', defaultModel: null, defaultEffort: null })],
      [],
    );
    expect(fitted?.row).toEqual({ id: 'p' });
  });

  it('[web-075] imports every account table but device, each once', () => {
    expect([...IMPORT_ORDER].sort()).toEqual(
      ACCOUNT_TABLES.filter((table) => table !== 'device').sort(),
    );
  });
});
