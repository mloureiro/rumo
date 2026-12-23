import type { UiTaskListItem } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import {
  isMergedOnly,
  priorityShown,
  prStatesOf,
  pulses,
  tagsOf,
  timeOf,
} from '../src/routes/board/badges.js';
import { countProposals, type Blocker, type BoardCard } from '../src/tasks/card-model.js';
import { agoText, inText, spanText } from '../src/time/format.js';
import { applyMove, groupByStatus, moveFor } from '../src/routes/board/columns.js';
import { BoardWorld, FROZEN_NOW, hours, isoAt, minutes } from './board-world.js';

const world = new BoardWorld();

const cardOf = async (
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

const blocker = (
  id: string,
  title: string | null,
  status: Blocker['status'] = 'todo',
): Blocker => ({ id, title, status: title === null ? null : status });

const tagsText = (card: BoardCard, usageHoldUntil: number | null = null): string[] =>
  tagsOf(card, { now: FROZEN_NOW, usageHoldUntil }).map(
    (tag) => `${tag.kind}: ${tag.label}${tag.more === undefined ? '' : ` +${tag.more}`}`,
  );

describe('card priority', () => {
  it('[web-036] only urgent and high show a priority badge', async () => {
    const shown = await Promise.all(
      (['urgent', 'high', 'normal', 'low'] as const).map(async (priority) =>
        priorityShown(await cardOf({ priority })),
      ),
    );
    expect(shown).toEqual(['urgent', 'high', null, null]);
  });
});

describe('card tags under a frozen clock', () => {
  it('[web-036] a plain task has no tags', async () => {
    expect(tagsText(await cardOf({ status: 'todo' }))).toEqual([]);
  });

  it('[web-036] every tag kind renders the same text on every run', async () => {
    const cases: Record<string, BoardCard> = {
      urgentQuestion: await cardOf({ status: 'needs-me', priority: 'urgent', openQuestion: true }),
      highAutoDone: await cardOf({ status: 'todo', priority: 'high', autoDone: true }),
      lowProposed: await cardOf({ status: 'backlog', priority: 'low', proposed: true }),
      delayed: await cardOf({ status: 'todo', notBefore: isoAt(hours(3)) }),
      watching: await cardOf({ status: 'running' }, { watches: 2 }),
      oneWatch: await cardOf({ status: 'running' }, { watches: 1 }),
      waking: await cardOf({ status: 'waiting', wakeAt: isoAt(minutes(20)) }),
      woken: await cardOf({ status: 'todo', woken: true }),
      slot: await cardOf({ status: 'todo', held: true }),
      repeat: await cardOf({ status: 'todo', scheduleId: 'sched1' }),
      paused: await cardOf({ status: 'todo', paused: true }),
      pausedElsewhere: await cardOf({ status: 'backlog', paused: true }),
      requestedLane: await cardOf({ status: 'todo', requestedLane: 'deep' }),
      runningLane: await cardOf({
        status: 'running',
        machine: 'laptop',
        lane: 'deep',
        borrowed: true,
      }),
      labelled: await cardOf({ status: 'todo' }, { labels: ['infra', 'urgent-fix'] }),
    };
    const rendered = Object.fromEntries(
      Object.entries(cases).map(([name, card]) => [name, tagsText(card)]),
    );
    expect(rendered).toMatchInlineSnapshot(`
      {
        "delayed": [],
        "highAutoDone": [
          "auto-done: Auto-done",
        ],
        "labelled": [
          "label: infra",
          "label: urgent-fix",
        ],
        "lowProposed": [
          "proposed: Proposed",
        ],
        "oneWatch": [
          "watches: 1 watch",
        ],
        "paused": [
          "pause: Paused",
        ],
        "pausedElsewhere": [],
        "repeat": [
          "repeat: Repeat",
        ],
        "requestedLane": [
          "lane: deep",
        ],
        "runningLane": [
          "borrowed: Borrowed",
        ],
        "slot": [
          "slot: Waits for a slot",
        ],
        "urgentQuestion": [
          "question: Question",
        ],
        "waking": [],
        "watching": [
          "watches: 2 watches",
        ],
        "woken": [],
      }
    `);
  });

  it('[web-036] a usage hold shows when a Todo task is held until a later time', async () => {
    const card = await cardOf({ status: 'todo' });
    expect(tagsText(card, FROZEN_NOW + hours(2))).toEqual(['usage-hold: Usage hold, ends in 2 h']);
    expect(tagsText(card, FROZEN_NOW - minutes(1))).toEqual([]);
  });

  it('[web-036] tags keep a fixed order, labels and the question first', async () => {
    const card = await cardOf(
      {
        status: 'todo',
        priority: 'high',
        openQuestion: true,
        autoDone: true,
        proposed: true,
        notBefore: isoAt(minutes(30)),
        held: true,
        scheduleId: 's',
        paused: true,
        requestedLane: 'deep',
      },
      { watches: 1, labels: ['a'] },
    );
    expect(tagsText(card, FROZEN_NOW + hours(1))).toEqual([
      'label: a',
      'question: Question',
      'auto-done: Auto-done',
      'proposed: Proposed',
      'watches: 1 watch',
      'usage-hold: Usage hold, ends in 1 h',
      'slot: Waits for a slot',
      'repeat: Repeat',
      'pause: Paused',
      'lane: deep',
    ]);
  });
});

describe('the marks of follow-ups', () => {
  const proposal = { status: 'backlog', createdBy: 'agent', proposed: true } as const;

  it.each([
    ['a card with no children', {}, [], []],
    ['two open proposals', {}, [proposal, proposal], ['proposals: 2 proposed']],
    [
      'one open and one discarded proposal',
      {},
      [proposal, { ...proposal, closed: true }],
      ['proposals: 1 proposed'],
    ],
    [
      'a proposal already started',
      {},
      [{ status: 'todo', createdBy: 'agent', proposed: false }],
      [],
    ],
    [
      'a card an agent created that is not proposed, between Question and Auto-done',
      { createdBy: 'agent', openQuestion: true, autoDone: true },
      [proposal],
      [
        'question: Question',
        'proposals: 1 proposed',
        'started-by-agent: Started by agent',
        'auto-done: Auto-done',
      ],
    ],
  ] as const)('[web-459] [web-461] %s', async (_name, own, children, expected) => {
    const parent = await cardOf({ status: 'todo', ...own });
    const cards = [parent];
    for (const child of children) {
      cards.push(await cardOf({ ...child, parentId: parent.task.id }));
    }
    const [counted] = countProposals(cards);
    expect(counted === undefined ? [] : tagsText(counted)).toEqual(expected);
  });
});

describe('the mark of a task that waits for another', () => {
  const waitsTag = async (
    status: UiTaskListItem['status'],
    blockers: readonly Blocker[],
  ): Promise<string[]> =>
    tagsText(await cardOf({ status, waitsFor: blockers.map((one) => one.id) }, { blockers }));

  it.each([
    ['one task', 'todo', [blocker('a', 'Ship the API')], ['waits: Waits for Ship the API']],
    [
      'three tasks, the first by the order added and a count of the rest',
      'todo',
      [blocker('a', 'Ship the API'), blocker('b', 'Write the docs'), blocker('c', 'Cut a release')],
      ['waits: Waits for Ship the API +2'],
    ],
    [
      'a task that is not in the loaded list',
      'todo',
      [blocker('a', null)],
      ['waits: Waits for a closed task'],
    ],
    [
      'a missing task first, then one that is listed',
      'backlog',
      [blocker('a', null), blocker('b', 'Write the docs')],
      ['waits: Waits for a closed task +1'],
    ],
    [
      'a card in Backlog',
      'backlog',
      [blocker('a', 'Ship the API')],
      ['waits: Waits for Ship the API'],
    ],
    ['a card in Running with a stale list', 'running', [blocker('a', 'Ship the API')], []],
    ['a card in Needs me with a stale list', 'needs-me', [blocker('a', 'Ship the API')], []],
    ['no unmet dependency', 'todo', [], []],
  ] as const)('[web-143] %s', async (_name, status, blockers, expected) => {
    expect(await waitsTag(status, blockers)).toEqual(expected);
  });

  it('[web-143] the tag title names every task waited for with its status', async () => {
    const card = await cardOf(
      { status: 'todo' },
      {
        blockers: [
          blocker('a', 'Ship the API', 'running'),
          blocker('b', null),
          blocker('c', 'Write the docs', 'backlog'),
        ],
      },
    );
    const tag = tagsOf(card, { now: FROZEN_NOW, usageHoldUntil: null }).find(
      (candidate) => candidate.kind === 'waits',
    );
    expect(tag?.title).toBe(
      'Waits for Ship the API (Running), a closed task, Write the docs (Backlog)',
    );
  });

  it('[web-143] sits after the slot tag and leaves the slot tag as it was', async () => {
    const card = await cardOf(
      { status: 'todo', held: true },
      { blockers: [blocker('a', 'Ship the API')] },
    );
    expect(tagsText(card)).toEqual(['slot: Waits for a slot', 'waits: Waits for Ship the API']);
  });
});

describe('card time line', () => {
  const timeOfCard = async (
    overrides: Partial<UiTaskListItem>,
    extra: Partial<Omit<BoardCard, 'task'>> = {},
  ): Promise<string | null> => timeOf(await cardOf(overrides, extra), FROZEN_NOW);

  it('[web-143] a blocked Todo card reads waits where an unblocked one reads queued, and a start time wins', async () => {
    const blockers = [blocker('a', 'Ship the API')];
    expect({
      blocked: await timeOfCard({ status: 'todo' }, { blockers }),
      unblocked: await timeOfCard({ status: 'todo' }),
      blockedAndDelayed: await timeOfCard(
        { status: 'todo', notBefore: isoAt(hours(2)) },
        { blockers },
      ),
      blockedAndWoken: await timeOfCard({ status: 'todo', woken: true }, { blockers }),
    }).toEqual({
      blocked: 'waits',
      unblocked: 'queued',
      blockedAndDelayed: 'starts in 2 h',
      blockedAndWoken: 'waits',
    });
  });

  it('[web-036] says what the task is doing or waiting for, by column', async () => {
    const lastNote = (minutesAgo: number): UiTaskListItem['lastNote'] => ({
      createdAt: isoAt(-minutes(minutesAgo)),
      preview: null,
      author: 'agent',
      kind: 'question',
    });
    const rendered = {
      running: await timeOfCard({ status: 'running', lastActiveAt: isoAt(-minutes(3)) }),
      runningSilent: await timeOfCard({ status: 'running' }),
      stopping: await timeOfCard({ status: 'running', stopRequested: true }),
      todoDelayed: await timeOfCard({ status: 'todo', notBefore: isoAt(hours(2)) }),
      todoDelayPassed: await timeOfCard({ status: 'todo', notBefore: isoAt(-minutes(5)) }),
      todoWoken: await timeOfCard({ status: 'todo', woken: true }),
      waiting: await timeOfCard({ status: 'waiting', wakeAt: isoAt(minutes(25)) }),
      waitingCheck: await timeOfCard({
        status: 'waiting',
        wakeAt: isoAt(minutes(2)),
        waitCheck: true,
      }),
      waitingNoWake: await timeOfCard({ status: 'waiting', lastNote: lastNote(10) }),
      needsMe: await timeOfCard({ status: 'needs-me', lastNote: lastNote(3) }),
      doneNoDate: await timeOfCard({ status: 'done' }),
    };
    expect(rendered).toEqual({
      running: 'active 3 min ago',
      runningSilent: 'No activity yet',
      stopping: 'Stopping',
      todoDelayed: 'starts in 2 h',
      todoDelayPassed: 'queued',
      todoWoken: 'Woken',
      waiting: 'wakes in 25 min',
      waitingCheck: 'checks, wakes in 2 min',
      waitingNoWake: '10 min ago',
      needsMe: '3 min ago',
      doneNoDate: null,
    });
  });
});

describe('running liveness pulse', () => {
  const pulsesFor = async (overrides: Partial<UiTaskListItem>): Promise<boolean> =>
    pulses(await cardOf(overrides), FROZEN_NOW);

  it('[web-120] a running card pulses until its last activity is 20 minutes old', async () => {
    const rendered = {
      fresh: await pulsesFor({ status: 'running', lastActiveAt: isoAt(-minutes(1)) }),
      justUnder: await pulsesFor({
        status: 'running',
        lastActiveAt: isoAt(-(minutes(20) - 1000)),
      }),
      exactlyQuiet: await pulsesFor({ status: 'running', lastActiveAt: isoAt(-minutes(20)) }),
      silent: await pulsesFor({ status: 'running' }),
      stopping: await pulsesFor({
        status: 'running',
        stopRequested: true,
        lastActiveAt: isoAt(-minutes(1)),
      }),
    };
    expect(rendered).toEqual({
      fresh: true,
      justUnder: true,
      exactlyQuiet: false,
      silent: true,
      stopping: false,
    });
  });

  it('[web-120] no other status pulses', async () => {
    const lastActiveAt = isoAt(-minutes(1));
    const shown = await Promise.all(
      (['backlog', 'todo', 'waiting', 'needs-me', 'done'] as const).map((status) =>
        pulsesFor({ status, lastActiveAt }),
      ),
    );
    expect(shown).toEqual([false, false, false, false, false]);
  });
});

describe('card pull request icons', () => {
  const pr = (state: 'open' | 'merged' | 'closed' | null) => ({ id: 'p', pr: 'abe1.x', state });

  it('[web-033] shows each known state in order, up to three, and counts the rest', async () => {
    const card = await cardOf({
      prs: [pr('open'), pr('merged'), pr('closed'), pr('open'), pr(null)],
    });
    expect(prStatesOf(card)).toEqual({ shown: ['open', 'merged', 'closed'], more: 1 });
    expect(isMergedOnly(card)).toBe(false);
  });

  it('[web-033] falls back to the prompt PR state when the task has none of its own', async () => {
    const card = await cardOf({ promptPrState: 'merged', prs: [pr(null)] });
    expect(prStatesOf(card)).toEqual({ shown: ['merged'], more: 0 });
    expect(isMergedOnly(card)).toBe(false);
  });

  it('[web-033] a task with only merged PRs is merged only', async () => {
    expect(isMergedOnly(await cardOf({ prs: [pr('merged'), pr('merged')] }))).toBe(true);
    expect(isMergedOnly(await cardOf({ prs: [] }))).toBe(false);
  });
});

describe('time text', () => {
  it('[web-036] spans round to the nearest unit', () => {
    expect(spanText(30_000)).toBe('under a minute');
    expect(spanText(minutes(5))).toBe('5 min');
    expect(spanText(hours(2))).toBe('2 h');
    expect(spanText(hours(72))).toBe('3 d');
    expect(inText(FROZEN_NOW + minutes(5), FROZEN_NOW)).toBe('in 5 min');
    expect(inText(FROZEN_NOW - 1, FROZEN_NOW)).toBeNull();
    expect(agoText(FROZEN_NOW - 10_000, FROZEN_NOW)).toBe('just now');
    expect(agoText(FROZEN_NOW - hours(1), FROZEN_NOW)).toBe('1 h ago');
  });
});

describe('column helpers', () => {
  it('[web-029] a move lands before or after the anchor, or at the end', async () => {
    const [a, b, c] = [
      await cardOf({ id: 'a', status: 'todo' }),
      await cardOf({ id: 'b', status: 'todo' }),
      await cardOf({ id: 'c', status: 'backlog' }),
    ];
    const ids = (cards: readonly BoardCard[]): string[] => cards.map((card) => card.task.id);
    const all = [a, b, c] as BoardCard[];
    expect(ids(applyMove(all, { id: 'c', status: 'todo', beforeId: 'a' }))).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(ids(applyMove(all, { id: 'c', status: 'todo', afterId: 'a' }))).toEqual(['a', 'c', 'b']);
    expect(ids(applyMove(all, { id: 'a', status: 'done' }))).toEqual(['b', 'c', 'a']);
    expect(
      groupByStatus(applyMove(all, { id: 'c', status: 'todo' })).todo.map((card) => card.task.id),
    ).toEqual(['a', 'b', 'c']);
    expect(moveFor('a', { status: 'todo', overCard: 'a', before: true }, all)).toBeNull();
    expect(
      moveFor('c', { status: 'todo', overCard: null, before: false }, [a, b] as BoardCard[]),
    ).toEqual({
      id: 'c',
      status: 'todo',
      afterId: 'b',
    });
    expect(moveFor('c', { status: 'todo', overCard: null, before: false }, [])).toEqual({
      id: 'c',
      status: 'todo',
    });
  });
});
