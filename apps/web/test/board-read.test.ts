import { describe, expect, it } from 'vitest';

import { OLD_AFTER_MS, readState } from '../src/tasks/board-read.js';

const NOW = 1_000_000;

describe('the state of the last read', () => {
  it.each([
    ['nothing was read', 'none', { readAt: 0, failed: true }],
    ['the read is recent', 'fresh', { readAt: NOW - 1_000 }],
    ['the last read failed', 'old', { readAt: NOW - 1_000, failed: true }],
    ['the read is 30 s old', 'fresh', { readAt: NOW - OLD_AFTER_MS }],
    ['the read is just over 30 s old', 'old', { readAt: NOW - OLD_AFTER_MS - 1 }],
    [
      'the page was shown again 5 s ago',
      'fresh',
      { readAt: NOW - 3_600_000, shownAt: NOW - 5_000 },
    ],
    ['the clock went back', 'fresh', { readAt: NOW + 3_600_000 }],
  ])('[web-625] when %s is %s', (_, state, read) => {
    expect(readState({ failed: false, shownAt: 0, now: NOW, ...read })).toBe(state);
  });
});
