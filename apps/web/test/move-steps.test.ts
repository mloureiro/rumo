import { describe, expect, it } from 'vitest';

import {
  planMove,
  type MoveBox,
  type MovingCard,
  type PlanCard,
} from '../src/routes/moving/drag-plan.js';
import {
  boxBeside,
  describePlan,
  hintOf,
  limitOf,
  stepFrom,
  type Direction,
  type PlanAt,
  type Step,
} from '../src/routes/moving/move-steps.js';

const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const LETTERS = { h: 'high', n: 'normal', l: 'low' } as const;

const card = (id: string): PlanCard => ({
  id,
  projectId: 'home',
  priority: LETTERS[id[0] as keyof typeof LETTERS],
  next: id.endsWith('R') ? 'resume' : 'fresh',
  notBefore: null,
});

const world = (
  moving: string,
  from: MoveBox,
  lists: Partial<Record<MoveBox, readonly string[]>>,
): PlanAt => {
  const mover: MovingCard = { ...card(moving), box: from };
  return (box, index) =>
    planMove(mover, box, index, (lists[box] ?? []).map(card), { now: NOW, anyProject: true });
};

const stepAt = (planAt: PlanAt, box: MoveBox, slot: number): Step => {
  const plan = planAt(box, slot);
  if (plan.kind !== 'place') throw new Error(plan.kind);
  return { slot, plan };
};

const ORDER: readonly MoveBox[] = [
  'proposals',
  'backlog',
  'todo',
  'running',
  'waiting',
  'needs-me',
  'done',
  'closed',
];

describe('one place up or down', () => {
  const planAt = world('n2', 'todo', { todo: ['nR', 'h1', 'n2', 'n3'] });
  const here = stepAt(planAt, 'todo', 2);

  it.each([
    { way: 'up', direction: -1, index: 1, priority: 'high' },
    { way: 'down', direction: 1, index: 3, priority: 'normal' },
  ] as const)('[web-571] goes one place $way', ({ direction, index, priority }) => {
    expect(stepFrom(planAt, here, 3, direction)?.plan).toMatchObject({ index, priority });
  });

  it.each([
    { at: 'a resuming card', slot: 1, direction: -1, says: 'Resumes stay first' },
    { at: 'the end', slot: 3, direction: 1, says: 'Already at the bottom of Todo' },
  ] as const)('[web-571] stops at $at and says why', ({ slot, direction, says }) => {
    const from = stepAt(planAt, 'todo', slot);

    expect(stepFrom(planAt, from, 3, direction)).toBeNull();
    expect(limitOf(planAt, from, 3, direction)).toBe(says);
  });
});

describe('the column beside', () => {
  it.each<{ held: string; from: MoveBox; at: MoveBox; way: Direction; next: MoveBox | null }>([
    { held: 'n1', from: 'todo', at: 'todo', way: -1, next: 'backlog' },
    { held: 'n1', from: 'todo', at: 'todo', way: 1, next: 'needs-me' },
    { held: 'n1', from: 'todo', at: 'backlog', way: -1, next: null },
    { held: 'n1', from: 'proposals', at: 'proposals', way: 1, next: 'todo' },
    { held: 'n1', from: 'proposals', at: 'todo', way: 1, next: 'closed' },
  ])('[web-571] from $at of a card of $from, going $way, is $next', (row) => {
    expect(boxBeside(world(row.held, row.from, {}), ORDER, row.at, row.way)).toBe(row.next);
  });
});

describe('what is said of a place', () => {
  const planAt = world('n1', 'todo', { todo: ['h1', 'n1'] });
  const names = { project: null, server: null };

  it.each<{ box: MoveBox; said: string; hint: string }>([
    {
      box: 'todo',
      said: 'Todo: 1 of 2 · becomes High.',
      hint: '↑ ↓ move within High · Space drops · Esc cancels',
    },
    {
      box: 'done',
      said: 'Done · Newest first: it lands on top.',
      hint: 'Space drops · Esc cancels',
    },
  ])('[web-571] names the place in $box', ({ box, said, hint }) => {
    const plan = planAt(box, 0);

    expect(describePlan(plan, 'normal', names)).toBe(said);
    expect(hintOf(plan)).toBe(hint);
  });
});
