import { describe, expect, it } from 'vitest';

import {
  DEFAULT_COLUMN_STATES,
  parseColumnStates,
  restoredColumn,
  trackSize,
  trackSizes,
  widthKeyOf,
  withColumnState,
} from '../src/routes/board/column-state.js';

describe('column states', () => {
  it('[web-108] start with Done as a slice and every other column full', () => {
    expect(parseColumnStates(null)).toEqual({
      todo: 'full',
      running: 'full',
      needsMe: 'full',
      done: 'slice',
      restore: { todo: 'full', running: 'full', needsMe: 'full', done: 'slice' },
    });
  });

  it('[web-108] follow Running for Waiting and have no width for the other statuses', () => {
    expect(widthKeyOf('waiting')).toBe('running');
    expect(widthKeyOf('needs-me')).toBe('needsMe');
    expect(widthKeyOf('backlog')).toBeNull();
  });

  it('[web-108] remember the state a column had before it became a rail and restore it on a click', () => {
    const slice = withColumnState(DEFAULT_COLUMN_STATES, 'done', 'rail');
    expect(slice.done).toBe('rail');
    expect(restoredColumn(slice, 'done').done).toBe('slice');

    const full = withColumnState(DEFAULT_COLUMN_STATES, 'todo', 'rail');
    expect(restoredColumn(full, 'todo').todo).toBe('full');
  });

  it('[web-108] keep the older restore state when a column is set to rail twice', () => {
    const once = withColumnState(DEFAULT_COLUMN_STATES, 'todo', 'slice');
    const rail = withColumnState(once, 'todo', 'rail');
    expect(withColumnState(rail, 'todo', 'rail')).toBe(rail);
    expect(restoredColumn(rail, 'todo').todo).toBe('slice');
  });

  it('[web-108] fall back to the defaults for a value that does not parse', () => {
    expect(parseColumnStates('{broken')).toEqual(DEFAULT_COLUMN_STATES);
    expect(parseColumnStates('"full"')).toEqual(DEFAULT_COLUMN_STATES);
  });

  it('[web-108] fall back per field and never restore into a rail', () => {
    const parsed = parseColumnStates(
      JSON.stringify({
        todo: 'rail',
        running: 'wide',
        done: 7,
        restore: { todo: 'rail', done: 'full' },
      }),
    );
    expect(parsed).toEqual({
      todo: 'rail',
      running: 'full',
      needsMe: 'full',
      done: 'slice',
      restore: { todo: 'full', running: 'full', needsMe: 'full', done: 'full' },
    });
  });

  it('[web-108] size slices as a quarter of the reference full width when no column is full', () => {
    const quarter = (rails: number, open: number, gaps: number) =>
      `calc((100% - ${rails} * var(--rumo-board-rail) - ${gaps} * var(--rumo-space-3)) / ${open * 4})`;
    expect(trackSizes(['slice', 'slice', 'slice', 'slice'])).toEqual(
      Array(4).fill(quarter(0, 4, 3)),
    );
    expect(trackSizes(['rail', 'slice', 'rail', 'slice'])).toEqual([
      'var(--rumo-board-rail)',
      quarter(2, 2, 3),
      'var(--rumo-board-rail)',
      quarter(2, 2, 3),
    ]);
    expect(trackSizes(['slice', 'full', 'rail'])).toEqual([
      'minmax(0, 1fr)',
      'minmax(0, 4fr)',
      'var(--rumo-board-rail)',
    ]);
  });

  it('[web-108] size a full track at four fractions, a slice at one and a rail at the rail token', () => {
    expect(trackSize('full')).toBe('minmax(0, 4fr)');
    expect(trackSize('slice')).toBe('minmax(0, 1fr)');
    expect(trackSize('rail')).toBe('var(--rumo-board-rail)');
  });
});
