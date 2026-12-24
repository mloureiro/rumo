import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { usageHolds } from '../src/components/machines/index.js';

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
