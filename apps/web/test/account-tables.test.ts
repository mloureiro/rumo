import { ACCOUNT_TABLES } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { IMPORT_ORDER } from '../src/keys/account-import.js';
import { notHeldSentence } from '../src/keys/account-tables.js';

describe('account tables', () => {
  it.each([
    [
      ['epics'],
      'This file holds epics, which this server does not offer. Update the server, then import the file again.',
    ],
    [
      ['epics', 'dependencies'],
      'This file holds epics and task dependencies, which this server does not offer. Update the server, then import the file again.',
    ],
  ] as const)('[web-075] names %j in the refusal sentence', (features, sentence) => {
    expect(notHeldSentence(features)).toBe(sentence);
  });

  it('[web-075] imports every account table but device, each once', () => {
    expect([...IMPORT_ORDER].sort()).toEqual(
      ACCOUNT_TABLES.filter((table) => table !== 'device').sort(),
    );
  });
});
