import { describe, expect, it } from 'vitest';

import { droppedPriority, FEATURES, type Priority } from '../src/index.js';

type Row = readonly [Priority, Priority | undefined, Priority | undefined, Priority];

const ROWS: readonly Row[] = [
  ['normal', undefined, undefined, 'normal'],
  ['normal', 'high', 'low', 'normal'],
  ['normal', 'normal', 'normal', 'normal'],
  ['normal', undefined, 'low', 'normal'],
  ['normal', 'urgent', undefined, 'normal'],
  ['low', 'high', 'normal', 'high'],
  ['urgent', 'normal', 'low', 'normal'],
  ['low', undefined, 'high', 'high'],
  ['urgent', 'low', undefined, 'low'],
];

describe('a drop', () => {
  it('[contract-027] the cross-project-order feature is declared', () => {
    expect(FEATURES).toContain('cross-project-order');
  });

  it.each(ROWS)(
    '[contract-027] a %s card under %s and over %s is %s',
    (own, above, below, priority) => {
      expect(droppedPriority(own, above, below)).toBe(priority);
    },
  );
});
