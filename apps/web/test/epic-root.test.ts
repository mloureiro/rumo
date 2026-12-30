import { describe, expect, it } from 'vitest';

import { rootOf } from '../src/epics/epic-root.js';

const card = (id: string, parentId: string | null, epicId: string | null = 'e1') => ({
  task: { id, parentId, epicId },
});

const epic = (rootTaskId: string | null) => ({ id: 'e1', rootTaskId });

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
    expect(rootOf(cards, epic(null))?.task.id ?? null).toBe(expected);
  });

  it('[web-566] takes a task whose parent is gone as the root once every task is loaded', () => {
    expect(rootOf([card('a', 'gone'), card('b', 'a')], epic(null), true)?.task.id).toBe('a');
  });

  it.each([
    ['the task the server keeps, over two roots', [card('a', null), card('b', null)], 'b'],
    [
      'the task the server keeps, over the one with no parent',
      [card('a', null), card('b', 'a')],
      'b',
    ],
    ['nothing while that task is not loaded', [card('a', null)], null],
    ['nothing once that task left the epic', [card('a', null), card('b', null, 'e2')], null],
  ])('[web-699] returns %s', (_name, cards, expected) => {
    expect(rootOf(cards, epic('b'), true)?.task.id ?? null).toBe(expected);
  });
});
