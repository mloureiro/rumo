import type { UiTaskListItem } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { reasonOf, type ReasonContext } from '../src/routes/board/card-reason.js';
import type { Blocker, BoardCard } from '../src/tasks/card-model.js';
import { failureOf, STOPPED_BY_OWNER } from '../src/tasks/failure.js';
import { FROZEN_NOW, hours, isoAt, minutes } from './board-world.js';
import { cardOf } from './card-of.js';

const offline = { lastSeenAt: FROZEN_NOW - hours(3) };
const blockers: readonly Blocker[] = [
  { id: 'a', title: 'Ship the API', status: 'running' },
  { id: 'b', title: 'Write the docs', status: 'todo' },
];
const failureNote = {
  createdAt: isoAt(0),
  preview: null,
  author: 'system',
  kind: 'event',
} as const;

interface Row {
  readonly name: string;
  readonly task: Partial<UiTaskListItem>;
  readonly card?: Partial<Omit<BoardCard, 'task'>>;
  readonly context?: Partial<ReasonContext>;
  readonly reason: string | null;
}

const ROWS: readonly Row[] = [
  {
    name: 'an open question shows its preview',
    task: { status: 'needs-me', openQuestion: true },
    card: { note: 'Which colour?' },
    reason: 'needs-me question: Which colour?',
  },
  {
    name: 'an open question that cannot be read',
    task: { status: 'needs-me', openQuestion: true },
    reason: 'needs-me question: The question cannot be read',
  },
  {
    name: 'a failed run shows the first sentence of its note',
    task: { status: 'needs-me', lastNote: failureNote },
    card: { note: 'The `claude` login on mac.local expired. Run it.\n\nThe log is elsewhere.' },
    reason: 'danger failure: The claude login on mac.local expired.',
  },
  {
    name: 'any other message is shown as it is',
    task: { status: 'needs-me' },
    card: { note: 'Done. Ready to review.' },
    reason: 'text: Done. Ready to review.',
  },
  {
    name: 'a stop was asked',
    task: { status: 'running', stopRequested: true, machine: 'mac' },
    reason: 'muted dot: Stopping · mac',
  },
  {
    name: 'silent for 20 minutes',
    task: { status: 'running', machine: 'mac', lastActiveAt: isoAt(-minutes(20)) },
    reason: 'warning dot: Active 20 min ago · mac',
  },
  {
    name: 'active',
    task: { status: 'running', machine: 'mac', lastActiveAt: isoAt(-minutes(19)) },
    reason: 'running dot: Active 19 min ago · mac',
  },
  {
    name: 'no activity yet',
    task: { status: 'running', machine: 'mac' },
    reason: 'running dot: No activity yet · mac',
  },
  {
    name: 'waiting',
    task: { status: 'waiting', wakeAt: isoAt(minutes(25)) },
    reason: 'muted clock: Wakes in 25 min',
  },
  {
    name: 'waiting that checks on wake',
    task: { status: 'waiting', wakeAt: isoAt(minutes(2)), waitCheck: true },
    reason: 'muted clock: Checks, wakes in 2 min',
  },
  { name: 'waiting with no time left', task: { status: 'waiting' }, reason: null },
  {
    name: 'blocked, in Todo',
    task: { status: 'todo' },
    card: { blockers },
    reason: 'danger blocked: Waits for Ship the API +1',
  },
  {
    name: 'blocked, in Backlog',
    task: { status: 'backlog' },
    card: { blockers: blockers.slice(0, 1) },
    reason: 'danger blocked: Waits for Ship the API',
  },
  { name: 'paused', task: { status: 'todo', paused: true }, reason: 'muted pause: Paused' },
  {
    name: 'a usage hold',
    task: { status: 'todo' },
    context: { usageHoldUntil: FROZEN_NOW + hours(2) },
    reason: 'warning usage-hold: Usage hold, ends in 2 h',
  },
  {
    name: 'no slot',
    task: { status: 'todo', held: true },
    reason: 'muted slot: Waits for a slot',
  },
  {
    name: 'a start time',
    task: { status: 'todo', notBefore: isoAt(hours(3)) },
    reason: 'muted clock: Starts in 3 h',
  },
  {
    name: 'a pinned machine that is offline',
    task: { status: 'todo', machine: 'mac' },
    context: { offline },
    reason: 'warning offline: mac is offline',
  },
  { name: 'nothing stops a Todo card', task: { status: 'todo' }, reason: null },
  {
    name: 'a Done card says nothing',
    task: { status: 'done' },
    card: { note: 'All done', blockers },
    reason: null,
  },
  {
    name: 'blocked wins over pause, hold, slot, start time and offline',
    task: {
      status: 'todo',
      paused: true,
      held: true,
      notBefore: isoAt(hours(3)),
      machine: 'mac',
    },
    card: { blockers: blockers.slice(0, 1) },
    context: { usageHoldUntil: FROZEN_NOW + hours(2), offline },
    reason: 'danger blocked: Waits for Ship the API',
  },
  {
    name: 'pause wins over a usage hold',
    task: { status: 'todo', paused: true },
    context: { usageHoldUntil: FROZEN_NOW + hours(2) },
    reason: 'muted pause: Paused',
  },
  {
    name: 'a question wins over a failure note',
    task: { status: 'needs-me', openQuestion: true, lastNote: failureNote },
    card: { note: 'Retry?' },
    reason: 'needs-me question: Retry?',
  },
];

describe('the one reason of a card', () => {
  it.each(ROWS)('[web-490] $name', async (row) => {
    const card = await cardOf(row.task, row.card);
    const reason = reasonOf(card, {
      now: FROZEN_NOW,
      usageHoldUntil: null,
      offline: null,
      ...row.context,
    });
    const said =
      reason === null
        ? null
        : `${[reason.tone, reason.icon].filter(Boolean).join(' ')}: ${reason.text}${
            reason.more === undefined ? '' : ` +${reason.more}`
          }`;
    expect(said).toBe(row.reason);
  });

  it('[web-490] the full text names every task waited for, and why an offline machine matters', async () => {
    const context = { now: FROZEN_NOW, usageHoldUntil: null, offline };
    const blocked = await cardOf({ status: 'todo' }, { blockers });
    const pinned = await cardOf({ status: 'todo', machine: 'mac' });

    expect(reasonOf(blocked, context)?.title).toBe(
      'Waits for Ship the API (Running), Write the docs (Todo)',
    );
    expect(reasonOf(pinned, context)?.title).toBe(
      'mac is offline, last seen 3 h ago. This task waits for it.',
    );
  });
});

describe('a failed run told from the last note', () => {
  const system = { author: 'system', kind: 'event' } as const;

  it.each([
    [
      'a failure report',
      system,
      'needs-me',
      'The agent stopped with an error on mac: boom. See the log.',
      'The agent stopped with an error on mac: boom.',
    ],
    [
      'a limit the worker enforced',
      system,
      'needs-me',
      'Stopped: the agent made no tool call for 30 minutes.',
      'Stopped: the agent made no tool call for 30 minutes.',
    ],
    ['the owner stopping the run', system, 'needs-me', STOPPED_BY_OWNER, null],
    // A take-back is a server note: the list carries no text for it, like any other server event.
    [
      'a task taken back by the server',
      { author: 'server', kind: 'event' },
      'needs-me',
      null,
      null,
    ],
    ['an agent comment', { author: 'agent', kind: 'comment' }, 'needs-me', 'I failed.', null],
    ['a pause, which lands in Todo', system, 'todo', 'Paused to free the lane.', null],
    ['a note that cannot be read', system, 'needs-me', null, null],
  ] as const)('[web-491] %s', (_name, note, status, preview, summary) => {
    expect(failureOf(note, status, preview)?.summary ?? null).toBe(summary);
  });
});
