import { describe, expect, it } from 'vitest';

import {
  LIST_KEYS,
  formatFilter,
  parseFilter,
  shownKeys,
  toggleFilter,
} from '../src/routes/list/list-filter.js';

describe('the List filter in the address', () => {
  it.each([
    ['nothing', null, []],
    ['an empty value', '', []],
    ['one status', 'backlog', ['backlog']],
    ['several, in any order', 'closed,proposals', ['proposals', 'closed']],
    ['a repeated one', 'todo,todo', ['todo']],
    ['unknown values, dropped', 'stuck,done,Todo', ['done']],
    ['only unknown values', 'stuck', []],
    ['all nine', LIST_KEYS.join(','), []],
  ])('[web-471] reads %s', (_name, value, expected) => {
    expect(parseFilter(value)).toEqual(expected);
  });

  it('[web-471] writes no value for every status, else the statuses in the List order', () => {
    expect(formatFilter([])).toBeNull();
    expect(formatFilter(['closed', 'backlog'])).toBe('backlog,closed');
  });

  it('[web-471] a chip adds its status, removes it again, and removing the last shows everything', () => {
    expect(toggleFilter([], 'backlog')).toEqual(['backlog']);
    expect(toggleFilter(['backlog'], 'proposals')).toEqual(['proposals', 'backlog']);
    expect(toggleFilter(['proposals', 'backlog'], 'backlog')).toEqual(['proposals']);
    expect(toggleFilter(['proposals'], 'proposals')).toEqual([]);
  });

  it('[web-471] adding the ninth status is the same as All', () => {
    expect(toggleFilter(LIST_KEYS.slice(0, -1), 'closed')).toEqual([]);
  });

  it('[web-472] shows every group, in the fixed order, without a filter', () => {
    expect(shownKeys([])).toEqual([
      'proposals',
      'backlog',
      'todo',
      'blocked',
      'running',
      'waiting',
      'needs-me',
      'done',
      'closed',
    ]);
    expect(shownKeys(['done'])).toEqual(['done']);
  });
});
