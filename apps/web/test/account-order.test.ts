import { describe, expect, it } from 'vitest';

import { orderBySelfReference } from '../src/keys/account-order.js';

const task = (id: string, parentId: string | null = null) => ({ id, parentId });

const idsOf = (rows: readonly { id: string }[]): string[] => rows.map((row) => row.id);

describe('orderBySelfReference()', () => {
  it('[web-075] moves a row named by an earlier row before it', () => {
    const rows = [task('child', 'parent'), task('parent')];
    expect(idsOf(orderBySelfReference('task', rows))).toEqual(['parent', 'child']);
  });

  it('[web-075] puts a chain of three given in reverse root first', () => {
    const rows = [task('c', 'b'), task('b', 'a'), task('a')];
    expect(idsOf(orderBySelfReference('task', rows))).toEqual(['a', 'b', 'c']);
  });

  it('[web-075] keeps the order of rows that name nothing', () => {
    const rows = [task('z'), task('m'), task('a')];
    expect(idsOf(orderBySelfReference('task', rows))).toEqual(['z', 'm', 'a']);
  });

  it('[web-075] keeps the place of a row naming a row that is absent', () => {
    const rows = [task('x'), task('orphan', 'gone'), task('y')];
    expect(idsOf(orderBySelfReference('task', rows))).toEqual(['x', 'orphan', 'y']);
  });

  it('[web-075] returns two rows naming each other once each', () => {
    const rows = [task('a', 'b'), task('b', 'a')];
    expect(idsOf(orderBySelfReference('task', rows)).sort()).toEqual(['a', 'b']);
  });

  it('[web-075] orders a chain of 20000 rows given leaf first without throwing', () => {
    const rows = Array.from({ length: 20_000 }, (_, index) =>
      task(`t-${19_999 - index}`, index === 19_999 ? null : `t-${19_998 - index}`),
    );
    const ordered = orderBySelfReference('task', rows);
    expect(ordered).toHaveLength(20_000);
    expect(ordered[0]?.id).toBe('t-0');
    expect(ordered[19_999]?.id).toBe('t-19999');
  });

  it('[web-075] names each row of a schedule or a note by its own key', () => {
    const schedules = [
      { id: 'after', afterScheduleId: 'first' },
      { id: 'first', afterScheduleId: null },
    ];
    const notes = [
      { id: 'answer', questionNoteId: 'question' },
      { id: 'question', questionNoteId: null },
    ];
    expect(idsOf(orderBySelfReference('schedule', schedules))).toEqual(['first', 'after']);
    expect(idsOf(orderBySelfReference('note', notes))).toEqual(['question', 'answer']);
  });

  it('[web-075] leaves the rows of a table with no such key as the file has them', () => {
    const rows = [task('child', 'parent'), task('parent')];
    expect(orderBySelfReference('project', rows)).toBe(rows);
  });
});
