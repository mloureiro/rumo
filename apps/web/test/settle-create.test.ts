import { describe, expect, it } from 'vitest';

import { settleCreate, type CreateOutcome } from '../src/new-task/settle-create.js';

const SENT = { title: 'sealed-by-this-try' };
const OTHER = { title: 'sealed-by-an-earlier-try' };

const CASES: readonly (readonly [string, { title: string } | null, boolean, CreateOutcome])[] = [
  ['the title this try sealed', SENT, false, 'created'],
  ['the title this try sealed, after an edit', SENT, true, 'created'],
  ['no task', null, true, 'created'],
  ["an earlier try's task, the draft unchanged", OTHER, false, 'existing'],
  ["an earlier try's task, the draft changed", OTHER, true, 'outdated'],
];

describe('settleCreate', () => {
  it.each(CASES)('[web-671] an answer with %s', (_name, answer, edited, outcome) => {
    expect(settleCreate(SENT, answer, { id: 'x', edited })).toBe(outcome);
  });
});
