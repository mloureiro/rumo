import { describe, expect, it } from 'vitest';

import { elapsedText } from '../src/native/list/elapsed.js';

describe('elapsedText()', () => {
  it.each([
    [0, 'just now'],
    [59, 'just now'],
    [60, '1 min ago'],
    [119, '1 min ago'],
    [3599, '59 min ago'],
    [3600, '1 hour ago'],
    [7200, '2 hours ago'],
    [86_399, '23 hours ago'],
    [86_400, '1 day ago'],
    [259_200, '3 days ago'],
  ])('reads %i seconds as %s', (seconds, text) => {
    expect(elapsedText(seconds)).toBe(text);
  });
});
