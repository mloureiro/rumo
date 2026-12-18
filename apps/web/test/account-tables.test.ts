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
import { EPIC_ID, taskRecord } from './account-rows.js';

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

  it('[web-075] imports every account table but device, each once', () => {
    expect([...IMPORT_ORDER].sort()).toEqual(
      ACCOUNT_TABLES.filter((table) => table !== 'device').sort(),
    );
  });
});
