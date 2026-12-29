import { describe, expect, it } from 'vitest';

import { nameClosedBlockers } from '../src/routes/board/closed-blockers.js';
import type { BoardCard } from '../src/tasks/card-model.js';

const card = (id: string, title: string, blockers: BoardCard['blockers'] = []): BoardCard =>
  ({ task: { id }, title, blockers }) as unknown as BoardCard;

describe('nameClosedBlockers()', () => {
  it('[web-490] names a closed blocker and leaves an open or unknown one as it is', () => {
    const open = { id: 'o1', title: 'Open one', status: 'todo' } as const;
    const unknown = { id: 'x1', title: null, status: null } as const;
    const held = card('t1', 'Held', [open, { id: 'c1', title: null, status: null }, unknown]);

    const [named] = nameClosedBlockers([held], [card('c1', 'Write the guide')]);

    expect(named?.blockers).toEqual([
      open,
      { id: 'c1', title: 'Write the guide', status: 'closed' },
      unknown,
    ]);
  });
});
