import type { UiTaskListItem } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { offlineMachine } from '../src/components/machines/pinned-offline.js';
import { reasonOf, type ReasonContext } from '../src/routes/board/card-reason.js';
import type { Blocker, BoardCard } from '../src/tasks/card-model.js';
import { failureOf, STOPPED_BY_OWNER } from '../src/tasks/failure.js';
import { FROZEN_NOW, hours, isoAt, minutes } from './board-world.js';
import { cardOf } from './card-of.js';

const offline = {
  lastSeenAt: FROZEN_NOW - hours(3),
  stopped: null,
  running: false,
  overPause: false,
};
const stop = { reason: 'keychain', since: FROZEN_NOW - minutes(5) } as const;
const stopped = { ...offline, stopped: stop, overPause: true };
const stoppedRunning = { ...stopped, running: true };
const blockers: readonly Blocker[] = [
  { id: 'a', title: 'Ship the API', status: 'running' },
  { id: 'b', title: 'Write the docs', status: 'todo' },
];
const questionNote = {
  createdAt: isoAt(0),
  author: 'agent',
  kind: 'question',
} as const;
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
    task: {
      status: 'needs-me',
      openQuestion: true,
      lastNote: { ...questionNote, preview: 'sealed with another key' },
    },
    reason: 'needs-me locked: The question cannot be read',
  },
  {
    name: 'an open question sent with no text for the card',
    task: {
      status: 'needs-me',
      openQuestion: true,
      lastNote: { ...questionNote, preview: null },
    },
    reason: 'needs-me question: Waits for your answer',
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
  {
    name: 'offline, in Backlog',
    task: { status: 'backlog', machine: 'mac' },
    context: { offline },
    reason: 'warning offline: mac is offline',
  },
  {
    name: 'a pinned machine whose worker is stopped',
    task: { status: 'todo', machine: 'mac' },
    context: { offline: stopped },
    reason: 'warning stopped: mac is stopped',
  },
  {
    name: 'a stopped machine wins over pause',
    task: { status: 'todo', machine: 'mac', paused: true },
    context: { offline: stopped },
    reason: 'warning stopped: mac is stopped',
  },
  {
    name: 'a silent machine wins over pause where the server reports stops',
    task: { status: 'todo', machine: 'mac', paused: true },
    context: { offline: { ...offline, overPause: true } },
    reason: 'warning offline: mac is offline',
  },
  {
    name: 'pause stays over a silent machine where the server does not report stops',
    task: { status: 'todo', machine: 'mac', paused: true },
    context: { offline },
    reason: 'muted pause: Paused',
  },
  {
    name: 'running on a stopped machine says so instead of its activity',
    task: { status: 'running', machine: 'mac', lastActiveAt: isoAt(-minutes(10)) },
    context: { offline: stoppedRunning },
    reason: 'warning stopped: mac is stopped',
  },
  { name: 'nothing stops a Todo card', task: { status: 'todo' }, reason: null },
  {
    name: 'a Done card says nothing',
    task: { status: 'done' },
    card: { note: 'All done', blockers },
    reason: null,
  },
  {
    name: 'a closed card says nothing, whatever status it kept',
    task: { status: 'needs-me', closed: true, lastNote: failureNote },
    card: { note: 'The run failed.', blockers },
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

describe('a stopped worker', () => {
  it.each([
    ['keychain', 'it waits for Keychain access on that Mac'],
    ['credentials', 'its credentials command fails'],
    ['crash', 'it exits when it starts'],
    ['setup', 'it could not be set up'],
  ] as const)('[web-694] the full text of a card says why for %s', async (reason, why) => {
    const context = { now: FROZEN_NOW, usageHoldUntil: null };
    const of = { ...stop, reason };
    const queued = await cardOf({ status: 'todo', machine: 'mac' });
    const running = await cardOf({ status: 'running', machine: 'mac' });

    expect(reasonOf(queued, { ...context, offline: { ...stopped, stopped: of } })?.title).toBe(
      `mac is stopped: ${why}. This task waits for it.`,
    );
    expect(
      reasonOf(running, { ...context, offline: { ...stoppedRunning, stopped: of } })?.title,
    ).toBe(`mac is stopped: ${why}. This task is not running.`);
  });

  const task = {
    closed: false,
    machine: 'mac',
    directoryId: 'd',
    legacyDirectory: null,
    next: 'fresh',
    sessionId: null,
    lastActiveAt: null,
  } as const;

  it.each([
    ['a running task on a stopped machine', 'running', stop, 0, true],
    ['a running task on a machine that is only silent', 'running', null, hours(3), false],
    ['a queued task on a machine stopped a moment ago', 'todo', stop, 0, true],
    ['a queued task on a silent machine', 'todo', null, hours(3), true],
    ['a queued task on a machine that answers', 'todo', null, 0, false],
    ['a waiting task on a stopped machine', 'waiting', stop, 0, false],
  ] as const)('[web-695] %s', (_name, status, stoppedBy, silence, shown) => {
    const seen = [{ name: 'mac', lastSeenAt: FROZEN_NOW - silence, stopped: stoppedBy }];

    expect(offlineMachine({ ...task, status }, seen, 270, FROZEN_NOW) !== null).toBe(shown);
  });

  it.each([
    ['active after the stop reads as running', minutes(1), stop.since, false],
    ['active before the stop is halted', minutes(10), stop.since, true],
    ['active at the moment of the stop is halted', minutes(5), stop.since, true],
    ['with no activity time is halted', null, stop.since, true],
    ['on a machine with no stop time is halted', minutes(1), null, true],
  ] as const)('[web-695] a running task %s', (_name, ago, since, halted) => {
    const seen = [{ name: 'mac', lastSeenAt: FROZEN_NOW, stopped: { ...stop, since } }];
    const lastActiveAt = ago === null ? null : isoAt(-ago);

    expect(
      offlineMachine({ ...task, status: 'running', lastActiveAt }, seen, 270, FROZEN_NOW) !== null,
    ).toBe(halted);
  });
});

describe('a failed run told from the last note', () => {
  const system = { author: 'system', kind: 'event' } as const;
  const server = { author: 'server', kind: 'event' } as const;
  const takenBack = 'Taken back from laptop: no sign of life for 20 minutes.';

  it.each([
    [
      'a failure report',
      system,
      'needs-me',
      'The agent stopped with an error on mac: boom. See the log.',
      'The agent stopped with an error on mac: boom.',
    ],
    [
      'a usage limit',
      system,
      'needs-me',
      "Claude's usage limit on mac is reached.",
      "Claude's usage limit on mac is reached.",
    ],
    ['the owner stopping the run', system, 'needs-me', STOPPED_BY_OWNER, null],
    ['a take-back by the server', server, 'needs-me', takenBack, takenBack],
    ['a server note with no text', server, 'needs-me', null, null],
    ['another server event', server, 'needs-me', 'Marked done.', null],
    ['an agent comment', { author: 'agent', kind: 'comment' }, 'needs-me', 'I failed.', null],
    ['a system comment', { author: 'system', kind: 'comment' }, 'needs-me', 'Started.', null],
    ['a pause, which lands in Todo', system, 'todo', 'Paused to free the lane.', null],
    ['a task with no note', null, 'needs-me', 'Boom.', null],
  ] as const)('[web-491] %s', (_name, note, status, text, sentence) => {
    expect(failureOf(note, status, text)?.sentence ?? null).toBe(sentence);
  });

  it('[web-491] keeps the whole note, the machine of each kind and when it was written', () => {
    const text = 'The `claude` run failed on mac. Run it again.\n\nThe log is on mac.';
    const at = isoAt(0);

    expect(failureOf({ ...system, by: 'mac', createdAt: at }, 'needs-me', text)).toEqual({
      sentence: 'The claude run failed on mac.',
      full: text,
      machine: 'mac',
      at,
    });
    expect(failureOf(system, 'needs-me', text)).toMatchObject({ machine: null, at: null });
    expect(failureOf({ ...server, by: 'board' }, 'needs-me', takenBack)?.machine).toBe('laptop');
  });
});
