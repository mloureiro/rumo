import { describe, expect, it } from 'vitest';

import { LIST_KEYS } from '../src/routes/list/list-filter.js';
import { groupsOf } from '../src/routes/list/list-groups.js';
import type { BoardCard } from '../src/tasks/card-model.js';

const card = (
  id: string,
  task: Record<string, unknown> = {},
  blockers: readonly unknown[] = [],
): BoardCard =>
  ({
    task: { id, status: 'backlog', proposed: false, closed: false, ...task },
    blockers,
  }) as unknown as BoardCard;

const idsOf = (groups: ReturnType<typeof groupsOf>) =>
  Object.fromEntries(groups.map((group) => [group.key, group.cards.map(({ task }) => task.id)]));

describe('the groups of the List', () => {
  it('[web-472] puts open proposals apart from parked tasks and a started one with its status', () => {
    const groups = groupsOf(
      [
        card('parked'),
        card('proposal', { proposed: true }),
        card('started', { status: 'todo' }),
        card('ran', { status: 'done' }),
      ],
      [],
      LIST_KEYS,
    );

    expect(idsOf(groups)).toMatchObject({
      proposals: ['proposal'],
      backlog: ['parked'],
      todo: ['started'],
      done: ['ran'],
    });
  });

  it('[web-773] puts a todo task with an open blocker in Blocked only, and one parked in Backlog stays there', () => {
    const waits = [{ id: 'b0', title: 'Blocker', status: 'running' }];
    const groups = groupsOf(
      [
        card('waits', { status: 'todo' }, waits),
        card('free', { status: 'todo' }),
        card('parked', {}, waits),
      ],
      [],
      LIST_KEYS,
    );

    expect(idsOf(groups)).toMatchObject({
      todo: ['free'],
      blocked: ['waits'],
      backlog: ['parked'],
    });
  });

  it('[web-472] keeps the order it was given inside each group', () => {
    const groups = groupsOf(
      [card('b', { status: 'todo' }), card('a', { status: 'todo' })],
      [card('z', { closed: true }), card('y', { closed: true })],
      LIST_KEYS,
    );

    expect(idsOf(groups)).toMatchObject({ todo: ['b', 'a'], closed: ['z', 'y'] });
  });

  it('[web-472] returns only the shown groups, empty ones included, with closed tasks only under Closed', () => {
    const groups = groupsOf(
      [card('parked'), card('queued', { status: 'todo' })],
      [card('gone', { closed: true, status: 'todo' })],
      ['todo', 'waiting', 'closed'],
    );

    expect(groups.map((group) => group.key)).toEqual(['todo', 'waiting', 'closed']);
    expect(idsOf(groups)).toEqual({ todo: ['queued'], waiting: [], closed: ['gone'] });
  });
});
