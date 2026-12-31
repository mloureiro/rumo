import { describe, expect, it } from 'vitest';

import {
  BLOCKED_BY_ITSELF,
  BLOCKED_ONLY,
  ONLY_AGENT,
  ONLY_WORKER,
  PROPOSAL_ONLY,
  planMove,
  type DropAt,
  type MoveBox,
  type MovePlan,
  type MovingCard,
  type PlanCard,
  type PlanOptions,
} from '../src/routes/moving/drag-plan.js';
import { labelOf, movedSentence } from '../src/routes/moving/move-words.js';

const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const LATER = '2026-11-26T12:00:00.000Z';

const LETTERS = { u: 'urgent', h: 'high', n: 'normal', l: 'low' } as const;

const card = (spec: string): PlanCard => {
  const [, id = '', flags = '', project = 'home', server] =
    /^([uhnl]\d*)([RD]?)(?:@(\w+))?(?:\/(\w+))?$/.exec(spec) ?? [];
  return {
    id: `${id}${flags}`,
    ...(server === undefined ? {} : { serverId: server }),
    projectId: project,
    priority: LETTERS[id[0] as keyof typeof LETTERS],
    next: flags === 'R' ? 'resume' : 'fresh',
    notBefore: flags === 'D' ? LATER : null,
  };
};

const cards = (list: string): PlanCard[] => (list === '' ? [] : list.split(' ').map(card));

const moving = (spec: string, box: MoveBox): MovingCard => ({ ...card(spec), box });

const options: PlanOptions = { now: NOW, anyProject: true };
const oldServer: PlanOptions = { now: NOW, anyProject: false };

const NAMES = { project: 'Home', server: null };

const label = (plan: MovePlan, mover: MovingCard): string =>
  labelOf(plan, mover.priority, NAMES).lines.join(' / ');

const placed = (plan: MovePlan) => {
  if (plan.kind !== 'place') throw new Error(`not a place: ${plan.kind}`);
  return plan;
};

interface Case {
  readonly name: string;
  readonly mover: string;
  readonly from?: MoveBox;
  readonly box?: MoveBox;
  readonly list: string;
  readonly at: DropAt;
  readonly says: string;
  readonly after?: string;
  readonly before?: string;
}

const PLACES: readonly Case[] = [
  {
    name: 'keeps the priority between equals',
    mover: 'n9',
    list: 'n1 n2',
    at: 1,
    says: '2 of 3 · stays Normal',
    after: 'n1',
    before: 'n2',
  },
  {
    name: 'raises it above a higher card',
    mover: 'n9',
    list: 'h1 h2 n3',
    at: 1,
    says: '2 of 4 · becomes High',
    after: 'h1',
    before: 'h2',
  },
  {
    name: 'lowers it below a lower card',
    mover: 'h9',
    list: 'n1 l2 l3',
    at: 2,
    says: '3 of 4 · becomes Low',
    after: 'l2',
    before: 'l3',
  },
  {
    name: 'takes the priority of the card above when a low card goes between High and Normal',
    mover: 'l9',
    list: 'h1 n2',
    at: 1,
    says: '2 of 3 · becomes High',
    after: 'h1',
    before: 'n2',
  },
  {
    name: 'raises it at the very top',
    mover: 'n9',
    list: 'u1 n2',
    at: 0,
    says: '1 of 3 · becomes Urgent',
    before: 'u1',
  },
  {
    name: 'lands on an empty box',
    mover: 'h9',
    list: '',
    at: 0,
    says: '1 of 1 · stays High',
  },
  {
    name: 'goes to the end when dropped on the area below the last card',
    mover: 'n9',
    list: 'n1 n2 n3',
    at: null,
    says: '4 of 4 · stays Normal',
    after: 'n3',
  },
  {
    name: 'stops a queued card below the resuming ones',
    mover: 'n9',
    list: 'n1R n2R n3',
    at: 0,
    says: '3 of 4 · stays Normal / Resumes stay first',
    before: 'n3',
  },
  {
    name: 'keeps a resuming card above the queued ones',
    mover: 'n9R',
    list: 'n1R n2 n3',
    at: 3,
    says: '2 of 4 · stays Normal / Resumes stay first',
    after: 'n1R',
  },
  {
    name: 'stops a queued card above the delayed ones',
    mover: 'n9',
    list: 'n1 n2D n3D',
    at: null,
    says: '2 of 4 · stays Normal / Delayed tasks stay last',
    after: 'n1',
  },
  {
    name: 'keeps a delayed card where its start time puts it',
    mover: 'n9D',
    list: 'n1 n9D',
    at: 0,
    says: '2 of 2 · stays Normal / Ordered by start time',
  },
  {
    name: 'orders a card from Needs me that resumes among the resuming ones',
    mover: 'n9R',
    from: 'needs-me',
    list: 'n1R n2',
    at: 0,
    says: '1 of 3 · stays Normal',
    before: 'n1R',
  },
  {
    name: 'forgets the delay and the resume order outside Todo',
    mover: 'n9D',
    box: 'backlog',
    list: 'n1R n2D',
    at: 1,
    says: '2 of 3 · stays Normal',
    after: 'n1R',
    before: 'n2D',
  },
  {
    name: 'reorders a proposal among proposals',
    mover: 'n9',
    from: 'proposals',
    box: 'proposals',
    list: 'n1 n9 n3',
    at: 2,
    says: '3 of 3 · stays Normal',
    after: 'n3',
  },
  {
    name: 'takes neighbours of another project where the server does',
    mover: 'n9',
    list: 'h1@work h2@work n3',
    at: 1,
    says: '2 of 4 · becomes High',
    after: 'h1',
    before: 'h2',
  },
];

const NO_PLACE_NAMED: readonly Case[] = [
  {
    name: 'the end of the normal cards',
    mover: 'n9',
    list: 'h1 n2 l3',
    at: 'own',
    says: '3 of 4 · stays Normal',
    after: 'n2',
    before: 'l3',
  },
  {
    name: 'the top when nothing is as high',
    mover: 'h9',
    list: 'n1 l2',
    at: 'own',
    says: '1 of 3 · stays High',
    before: 'n1',
  },
  {
    name: 'the end of a box of higher cards',
    mover: 'l9',
    list: 'h1 n2',
    at: 'own',
    says: '3 of 3 · stays Low',
    after: 'n2',
  },
];

const OLD_SERVER: readonly Case[] = [
  {
    name: 'names the place when its own project alone fixes it',
    mover: 'n9',
    list: 'n1 h2@work n3',
    at: null,
    says: '4 of 4 · stays Normal',
    after: 'n3',
  },
  {
    name: 'counts in its own project when cards of another one sit between its neighbours',
    mover: 'n9',
    list: 'n1 n2@work n3',
    at: 1,
    says: '2 of 3 in Home · stays Normal',
    after: 'n1',
    before: 'n3',
  },
  {
    name: 'ignores the priority of a neighbour of another project',
    mover: 'n9',
    list: 'h1@work h2@work n3',
    at: 1,
    says: '3 of 4 · stays Normal',
    before: 'n3',
  },
  {
    name: 'counts in its own project when only another one has cards of that priority',
    mover: 'n9',
    list: 'n1@work n2@work',
    at: 1,
    says: '1 of 1 in Home · stays Normal',
  },
];

describe('planMove', () => {
  const run = (row: Case, how: PlanOptions): void => {
    const mover = moving(row.mover, row.from ?? row.box ?? 'todo');
    const plan = placed(planMove(mover, row.box ?? 'todo', row.at, cards(row.list), how));
    expect(label(plan, mover)).toBe(row.says);
    expect(plan.anchors).toEqual({
      ...(row.after === undefined ? {} : { afterId: row.after }),
      ...(row.before === undefined ? {} : { beforeId: row.before }),
    });
  };

  it.each(PLACES)('[web-502] $name', (row) => run(row, options));

  it.each(NO_PLACE_NAMED)('[web-506] a move that names no place goes to $name', (row) =>
    run(row, options),
  );

  it.each(OLD_SERVER)('[web-507] with an older server $name', (row) => run(row, oldServer));

  it('[web-502] writes nothing for the same place', () => {
    const plan = planMove(moving('n2', 'todo'), 'todo', 1, cards('n1 n2 n3'), options);
    expect(plan).toMatchObject({ index: 1, writes: false });
  });

  it('[web-502] writes a move inside the box and into another one', () => {
    expect(planMove(moving('n2', 'todo'), 'todo', 0, cards('n1 n2 n3'), options)).toMatchObject({
      writes: true,
    });
    expect(planMove(moving('n9', 'done'), 'todo', 0, [], options)).toMatchObject({ writes: true });
  });

  it('[web-507] with an older server writes nothing while its own project keeps the same order', () => {
    const plan = planMove(moving('n9', 'todo'), 'todo', 0, cards('n1@work n9 n3'), oldServer);
    expect(plan).toMatchObject({ writes: false });
  });

  it.each([
    { from: 'todo', box: 'running', reason: ONLY_WORKER },
    { from: 'todo', box: 'waiting', reason: ONLY_WORKER },
    { from: 'backlog', box: 'proposals', reason: ONLY_AGENT },
    { from: 'proposals', box: 'backlog', reason: PROPOSAL_ONLY },
    { from: 'proposals', box: 'needs-me', reason: PROPOSAL_ONLY },
    { from: 'proposals', box: 'done', reason: PROPOSAL_ONLY },
    { from: 'proposals', box: 'running', reason: PROPOSAL_ONLY },
  ] as const)('[web-503] refuses a $from card on $box', ({ from, box, reason }) => {
    const plan = planMove(moving('n9', from), box, 0, [], options);
    expect(plan).toEqual({ kind: 'refuse', box, reason });
    expect(labelOf(plan, 'normal', NAMES)).toEqual({ tone: 'danger', lines: [reason] });
  });

  it.each([
    { from: 'todo', box: 'blocked', reason: BLOCKED_ONLY },
    { from: 'backlog', box: 'blocked', reason: BLOCKED_ONLY },
    { from: 'proposals', box: 'blocked', reason: BLOCKED_ONLY },
    { from: 'blocked', box: 'blocked', reason: BLOCKED_ONLY },
    { from: 'blocked', box: 'todo', reason: BLOCKED_BY_ITSELF },
    { from: 'blocked', box: 'running', reason: ONLY_WORKER },
    { from: 'blocked', box: 'waiting', reason: ONLY_WORKER },
    { from: 'blocked', box: 'proposals', reason: ONLY_AGENT },
  ] as const)('[web-761] refuses a $from card on $box', ({ from, box, reason }) => {
    const plan = planMove(moving('n9', from), box, 0, [], options);
    expect(plan).toEqual({ kind: 'refuse', box, reason });
  });

  it.each([
    { box: 'backlog', kind: 'place' },
    { box: 'needs-me', kind: 'top' },
    { box: 'done', kind: 'top' },
    { box: 'closed', kind: 'top' },
  ] as const)('[web-761] takes a blocked card dropped on $box', ({ box, kind }) => {
    expect(planMove(moving('n9', 'blocked'), box, 0, cards('n1'), options).kind).toBe(kind);
  });

  it.each([
    { from: 'todo', box: 'needs-me', says: 'Needs me · Newest first: it lands on top' },
    { from: 'todo', box: 'done', says: 'Done · Newest first: it lands on top' },
    { from: 'proposals', box: 'closed', says: 'Closed · Closes the task' },
    { from: 'done', box: 'done', says: 'Done · Stays where it is' },
  ] as const)('[web-502] puts a $from card dropped on $box on top', ({ from, box, says }) => {
    const mover = moving('n9', from);
    const plan = planMove(mover, box, 2, cards('n1 n2'), options);
    expect(plan).toMatchObject({ kind: 'top', index: 0 });
    expect(label(plan, mover)).toBe(says);
  });

  it('[web-502] starts a proposal at the place shown in Todo', () => {
    const plan = planMove(moving('n9', 'proposals'), 'todo', 0, cards('h1 n2'), options);
    expect(plan).toMatchObject({ index: 0, priority: 'high', anchors: { beforeId: 'h1' } });
  });

  describe('several servers', () => {
    const two: PlanOptions = { ...options, servers: ['a', 'b'] };
    const list = cards('n1/a n2/a n3/b n4/b');

    it.each([
      { at: 0, index: 2, anchors: { beforeId: 'n3' } },
      { at: 3, index: 3, anchors: { afterId: 'n3', beforeId: 'n4' } },
    ])('[web-502] keeps a card among its own server, dropped at $at', ({ at, index, anchors }) => {
      const plan = planMove(moving('n9/b', 'backlog'), 'todo', at, list, two);
      expect(plan).toMatchObject({ index, total: 5, anchors });
    });

    it('[web-502] finds the place of a server that has no card in the box', () => {
      const plan = planMove(moving('n9/a', 'backlog'), 'todo', 2, cards('n3/b n4/b'), two);
      expect(plan).toMatchObject({ index: 0, total: 3, anchors: {} });
    });

    it('[web-502] says whose cards a card lands on top of', () => {
      const mover = moving('n9/b', 'todo');
      const plan = planMove(mover, 'done', 0, cards('n1/a'), two);
      expect(labelOf(plan, 'normal', { project: null, server: 'Office' }).lines).toEqual([
        'Done · Newest first: it lands on top of Office',
      ]);
    });
  });
});

describe('the sentence after a move', () => {
  const from = { box: 'todo', priority: 'normal' } as const;

  it.each([
    { box: 'todo', list: 'n1 n2', at: 0, says: 'Fix it is 1 of 3 in Todo.' },
    { box: 'todo', list: 'h1 h2', at: 1, says: 'Fix it is 2 of 3 in Todo, now High.' },
    { box: 'backlog', list: 'n1', at: 0, says: 'Fix it moved to Backlog.' },
    { box: 'needs-me', list: '', at: 0, says: 'Fix it moved to Needs me.' },
    { box: 'closed', list: '', at: 0, says: 'Fix it closed.' },
  ] as const)('[web-504] says "$says"', ({ box, list, at, says }) => {
    const plan = planMove(moving('n9', 'todo'), box, at, cards(list), options);
    if (plan.kind === 'refuse') throw new Error(plan.reason);
    expect(movedSentence('Fix it', plan, from, NAMES)).toBe(says);
  });

  it('[web-762] says why a card that lands in Blocked is not in Todo', () => {
    const plan = planMove(moving('n9', 'backlog'), 'todo', 0, cards('n1'), options);
    if (plan.kind === 'refuse') throw new Error(plan.reason);

    expect(
      movedSentence('Fix it', plan, { box: 'backlog', priority: 'normal' }, NAMES, 'blocked'),
    ).toBe('Fix it moved to Blocked until what it waits for is done.');
  });
});
