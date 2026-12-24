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
  it('[web-495] start with Backlog and Done half-hidden, Closed as a bar and the other columns full', () => {
    expect(parseColumnStates(null)).toEqual({
      backlog: 'slice',
      todo: 'full',
      running: 'full',
      needsMe: 'full',
      done: 'slice',
      closed: 'rail',
      restore: {
        backlog: 'slice',
        todo: 'full',
        running: 'full',
        needsMe: 'full',
        done: 'slice',
        closed: 'full',
      },
    });
  });

  it('[web-495] read a value stored before Backlog and Closed had widths and keep what it chose', () => {
    const old = JSON.stringify({
      todo: 'rail',
      running: 'slice',
      needsMe: 'full',
      done: 'full',
      restore: { todo: 'slice', running: 'full', needsMe: 'full', done: 'slice' },
    });
    expect(parseColumnStates(old)).toEqual({
      backlog: 'slice',
      todo: 'rail',
      running: 'slice',
      needsMe: 'full',
      done: 'full',
      closed: 'rail',
      restore: {
        backlog: 'slice',
        todo: 'slice',
        running: 'full',
        needsMe: 'full',
        done: 'slice',
        closed: 'full',
      },
    });
  });

  it('[web-108] follow Running for Waiting and Backlog for Proposals', () => {
    expect(widthKeyOf('waiting')).toBe('running');
    expect(widthKeyOf('proposals')).toBe('backlog');
    expect(widthKeyOf('needs-me')).toBe('needsMe');
    expect(widthKeyOf('closed')).toBe('closed');
  });

  it('[web-108] remember the state a column had before it became a rail and restore it', () => {
    const slice = withColumnState(DEFAULT_COLUMN_STATES, 'done', 'rail');
    expect(slice.done).toBe('rail');
    expect(restoredColumn(slice, 'done').done).toBe('slice');
    expect(restoredColumn(DEFAULT_COLUMN_STATES, 'closed').closed).toBe('full');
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
      ...DEFAULT_COLUMN_STATES,
      todo: 'rail',
      restore: { ...DEFAULT_COLUMN_STATES.restore, done: 'full' },
    });
  });

  it('[web-108] size a full track at no less than its minimum, a slice and a rail at their tokens', () => {
    expect(trackSize('full')).toBe('minmax(var(--rumo-board-column-min), 1fr)');
    expect(trackSize('slice')).toBe('var(--rumo-board-slice)');
    expect(trackSize('rail')).toBe('var(--rumo-board-rail)');
  });
});
