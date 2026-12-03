import { describe, expect, it } from 'vitest';

import {
  DEFAULT_COLUMN_STATES,
  parseColumnStates,
  restoredColumn,
  trackSize,
  widthKeyOf,
  withColumnState,
} from '../src/routes/board/column-state.js';

describe('column states', () => {
  it('start with Done as a slice and every other column full', () => {
    expect(parseColumnStates(null)).toEqual({
      todo: 'full',
      running: 'full',
      needsMe: 'full',
      done: 'slice',
      restore: { todo: 'full', running: 'full', needsMe: 'full', done: 'slice' },
    });
  });

  it('follow Running for Waiting and have no width for the other statuses', () => {
    expect(widthKeyOf('waiting')).toBe('running');
    expect(widthKeyOf('needs-me')).toBe('needsMe');
    expect(widthKeyOf('backlog')).toBeNull();
  });

  it('remember the state a column had before it became a rail and restore it on a click', () => {
    const slice = withColumnState(DEFAULT_COLUMN_STATES, 'done', 'rail');
    expect(slice.done).toBe('rail');
    expect(restoredColumn(slice, 'done').done).toBe('slice');

    const full = withColumnState(DEFAULT_COLUMN_STATES, 'todo', 'rail');
    expect(restoredColumn(full, 'todo').todo).toBe('full');
  });

  it('keep the older restore state when a column is set to rail twice', () => {
    const once = withColumnState(DEFAULT_COLUMN_STATES, 'todo', 'slice');
    const rail = withColumnState(once, 'todo', 'rail');
    expect(withColumnState(rail, 'todo', 'rail')).toBe(rail);
    expect(restoredColumn(rail, 'todo').todo).toBe('slice');
  });

  it('fall back to the defaults for a value that does not parse', () => {
    expect(parseColumnStates('{broken')).toEqual(DEFAULT_COLUMN_STATES);
    expect(parseColumnStates('"full"')).toEqual(DEFAULT_COLUMN_STATES);
  });

  it('fall back per field and never restore into a rail', () => {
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

  it('size a full track at four fractions, a slice at one and a rail at the rail token', () => {
    expect(trackSize('full')).toBe('minmax(0, 4fr)');
    expect(trackSize('slice')).toBe('minmax(0, 1fr)');
    expect(trackSize('rail')).toBe('var(--rumo-board-rail)');
  });
});
