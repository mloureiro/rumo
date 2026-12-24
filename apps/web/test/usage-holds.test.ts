import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { usageHoldUntil, usageHolds, type HeldTask } from '../src/components/machines/index.js';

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
};
const pinned: HeldTask = { ...unpinned, machine: 'mini', directoryId: 'd1' };

const machine = (name: string, until?: number) => ({
  name,
  heldUntil: new Map(until === undefined ? [] : [['t1', until]]),
});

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
  ])('[web-490] $name', ({ task, machines, until }) => {
    expect(usageHoldUntil(task, machines, now)).toBe(until);
  });
});
