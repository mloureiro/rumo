import { describe, expect, it } from 'vitest';

import { rootOf } from '../src/epics/epic-root.js';

const card = (id: string, parentId: string | null, epicId: string | null = 'e1') => ({
  task: { id, parentId, epicId },
});

describe('rootOf()', () => {
  it.each([
    ['the one task with no parent', [card('a', null), card('b', 'a'), card('c', 'b')], 'a'],
    ['the one task whose parent is outside the epic', [card('x', null, null), card('a', 'x')], 'a'],
    ['nothing when the epic has no task', [card('x', null, 'e2')], null],
    ['nothing when every task has its parent inside', [card('a', 'b'), card('b', 'a')], null],
    ['nothing with two roots', [card('a', null), card('b', null)], null],
    ['nothing when the root is not loaded', [card('b', 'a')], null],
    [
      'nothing when one task hangs from a task not loaded',
      [card('a', null), card('c', 'gone')],
      null,
    ],
  ])('[web-566] returns %s', (_name, cards, expected) => {
    expect(rootOf(cards, 'e1')?.task.id ?? null).toBe(expected);
  });

  it('[web-566] takes a task whose parent is gone as the root once every task is loaded', () => {
    expect(rootOf([card('a', 'gone'), card('b', 'a')], 'e1', true)?.task.id).toBe('a');
  });
});
