import { describe, expect, it } from 'vitest';

import { boxOf, groupByBox, withoutIdleBoxes } from '../src/routes/board/boxes.js';
import type { BoardCard } from '../src/tasks/card-model.js';

const WAITS = [{ id: 'b0', title: 'Blocker', status: 'running' }];

const card = (task: Record<string, unknown>, blockers: readonly unknown[] = []): BoardCard =>
  ({
    task: { id: 't1', status: 'todo', proposed: false, closed: false, ...task },
    blockers,
  }) as unknown as BoardCard;

describe('the box of a card', () => {
  it.each([
    { name: 'a todo task with an open blocker', task: {}, blockers: WAITS, box: 'blocked' },
    { name: 'a todo task without one', task: {}, blockers: [], box: 'todo' },
    { name: 'a paused todo task without one', task: { paused: true }, blockers: [], box: 'todo' },
    {
      name: 'a closed todo task with a blocker',
      task: { closed: true },
      blockers: WAITS,
      box: 'closed',
    },
    {
      name: 'a backlog task with a blocker',
      task: { status: 'backlog' },
      blockers: WAITS,
      box: 'backlog',
    },
    {
      name: 'a proposal with a blocker',
      task: { status: 'backlog', proposed: true },
      blockers: WAITS,
      box: 'proposals',
    },
    {
      name: 'a running task with a blocker',
      task: { status: 'running' },
      blockers: WAITS,
      box: 'running',
    },
  ])('[web-760] puts $name in $box', ({ task, blockers, box }) => {
    expect(boxOf(card(task, blockers))).toBe(box);
  });

  it('[web-760] moves a task from Blocked to Todo once its last blocker is gone', () => {
    expect(boxOf(card({}, WAITS))).toBe('blocked');
    expect(boxOf(card({}, []))).toBe('todo');
  });

  it('[web-761] leaves Blocked out while it holds nothing and keeps it beside Todo otherwise', () => {
    const tracks = [
      ['todo', 'blocked'],
      ['running', 'waiting'],
    ] as const;

    expect(withoutIdleBoxes(tracks, groupByBox([card({})]))).toEqual([['todo'], ['running']]);
    expect(withoutIdleBoxes(tracks, groupByBox([card({}, WAITS)]))).toEqual([
      ['todo', 'blocked'],
      ['running'],
    ]);
  });
});
