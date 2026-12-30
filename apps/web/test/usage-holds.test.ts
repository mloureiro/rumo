import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  usageHoldUntil,
  usageHolds,
  usageOpen,
  type HeldTask,
  type HoldingMachine,
} from '../src/components/machines/index.js';

const golden = JSON.parse(
  readFileSync(join(process.cwd(), '../cli/test/fixtures/usage-document.json'), 'utf8'),
) as { readonly windows: Record<string, object> };

const later = Date.parse('2026-11-25T18:00:00.000Z');
const earlier = Date.parse('2026-11-25T14:00:00.000Z');

const holdsWith = (changes: object): [string, number][] => [
  ...usageHolds(JSON.stringify({ ...golden, ...changes })),
];

const windowsWith = (name: string, window: unknown): object => ({
  windows: { ...golden.windows, [name]: window },
});

describe('the holds of a usage document', () => {
  it.each([
    { name: 'two reached windows end at the later reset', changes: {}, until: later },
    {
      name: 'the later reset wins in either order',
      changes: { reached: ['sevenDay', 'fiveHour'] },
      until: later,
    },
    {
      name: 'a window under its limit does not extend the hold',
      changes: { reached: ['fiveHour'] },
      until: earlier,
    },
  ])('[web-490] $name', ({ changes, until }) => {
    expect(holdsWith(changes)).toEqual([['t1', until]]);
  });

  it.each([
    { name: 'no window is reached', changes: { reached: [] } },
    { name: 'the reached list is not a list', changes: { reached: 'sevenDay' } },
    { name: 'a reached window is missing', changes: { reached: ['fiveHour', 'monthly'] } },
    { name: 'a reached window is not an object', changes: windowsWith('sevenDay', null) },
    { name: 'a reset time cannot be read', changes: windowsWith('sevenDay', { resetsAt: 'soon' }) },
    { name: 'there are no windows', changes: { windows: undefined } },
    { name: 'the held ids are a count only', changes: { heldTasks: undefined } },
  ])('[web-490] shows no hold when $name', ({ changes }) => {
    expect(holdsWith(changes)).toEqual([]);
  });

  it.each([null, '', '{', 'null', '[]', '7'])(
    '[web-490] shows no hold for the document %j',
    (text) => {
      expect(usageHolds(text).size).toBe(0);
    },
  );
});

describe('the tasks a usage document leaves open', () => {
  it("[web-490] reads them from the CLI's own document", () => {
    expect([...usageOpen(JSON.stringify(golden))]).toEqual(['t2']);
  });

  it.each([null, '{', '{}', '{"openTasks":2}'])('[web-490] reads none from %j', (text) => {
    expect(usageOpen(text).size).toBe(0);
  });
});

const now = Date.parse('2026-11-25T12:00:00.000Z');
const past = now - 60_000;

const unpinned: HeldTask = {
  id: 't1',
  status: 'todo',
  closed: false,
  machine: null,
  directoryId: null,
  legacyDirectory: null,
  next: 'fresh',
  sessionId: null,
  lastActiveAt: null,
};
const pinned: HeldTask = { ...unpinned, machine: 'mini', directoryId: 'd1' };

const WITHIN = 270;

const machine = (
  name: string,
  until?: number,
  changes: Partial<HoldingMachine> = {},
): HoldingMachine => ({
  name,
  heldUntil: new Map(until === undefined ? [] : [['t1', until]]),
  openTasks: new Set(),
  incompatible: false,
  lastSeenAt: now,
  stopped: undefined,
  ...changes,
});

const open: Partial<HoldingMachine> = { openTasks: new Set(['t1']) };
const offline: Partial<HoldingMachine> = { lastSeenAt: now - (WITHIN + 1) * 1000 };

describe('the hold of a task across machines', () => {
  it.each([
    {
      name: 'ends at the earliest of two holds',
      task: unpinned,
      machines: [machine('laptop', later), machine('mini', earlier)],
      until: earlier,
    },
    {
      name: 'skips a past end on the first machine for a live one on the second',
      task: unpinned,
      machines: [machine('laptop', past), machine('mini', later)],
      until: later,
    },
    {
      name: 'is absent when every end has passed',
      task: unpinned,
      machines: [machine('laptop', past), machine('mini', now)],
      until: null,
    },
    {
      name: 'of a pinned task is the hold of its own machine',
      task: pinned,
      machines: [machine('laptop', earlier), machine('mini', later)],
      until: later,
    },
    {
      name: 'of a pinned task is absent when only another machine holds it',
      task: pinned,
      machines: [machine('laptop', earlier), machine('mini')],
      until: null,
    },
    {
      name: 'of a task that only names a machine counts every machine',
      task: { ...unpinned, machine: 'mini' },
      machines: [machine('laptop', earlier), machine('mini', later)],
      until: earlier,
    },
    {
      name: 'is absent when an online machine can take the task',
      task: unpinned,
      machines: [machine('laptop', later), machine('mini', undefined, open)],
      until: null,
    },
    {
      name: 'stays when the machine that can take the task is offline',
      task: unpinned,
      machines: [machine('laptop', later), machine('mini', undefined, { ...open, ...offline })],
      until: later,
    },
    {
      name: 'stays when the machine that can take the task is incompatible',
      task: unpinned,
      machines: [
        machine('laptop', later),
        machine('mini', undefined, { ...open, incompatible: true }),
      ],
      until: later,
    },
    {
      name: 'stays when its machine is offline and no other can take the task',
      task: unpinned,
      machines: [machine('laptop', later, offline), machine('mini')],
      until: later,
    },
    {
      name: 'of a pinned task stays when another machine lists it as open',
      task: pinned,
      machines: [machine('mini', later), machine('laptop', undefined, open)],
      until: later,
    },
    {
      name: 'stays when the only machine listing the task as open is stopped',
      task: unpinned,
      machines: [
        machine('laptop', later),
        machine('mini', undefined, { ...open, stopped: { reason: 'crash', since: now } }),
      ],
      until: later,
    },
  ])('[web-490] $name', ({ task, machines, until }) => {
    expect(usageHoldUntil(task, machines, WITHIN, now)).toBe(until);
  });

  it('[web-490] counts a machine as online when the server gives no presence', () => {
    const machines = [
      machine('laptop', later),
      machine('mini', undefined, { ...open, ...offline }),
    ];
    expect(usageHoldUntil(unpinned, machines, null, now)).toBeNull();
  });
});
