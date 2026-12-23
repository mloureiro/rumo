import type { UiTaskListItem } from '@rumo/contract';

import type { BoardCard } from '../src/tasks/card-model.js';
import { BoardWorld } from './board-world.js';

const world = new BoardWorld();

export const cardOf = async (
  overrides: Partial<UiTaskListItem>,
  extra: Partial<Omit<BoardCard, 'task'>> = {},
): Promise<BoardCard> => {
  const seeded = await world.seed({ id: `t${world.tasks.length}`, title: 'x', overrides });
  return {
    task: seeded,
    title: 'x',
    icon: null,
    labels: [],
    note: null,
    watches: 0,
    context: null,
    blockers: [],
    proposals: 0,
    ...extra,
  };
};
