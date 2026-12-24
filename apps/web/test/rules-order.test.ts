import { describe, expect, it } from 'vitest';

import { moveRule } from '../src/routes/settings/rules-order.js';

const RULES = ['a', 'b', 'c'];

describe('moving a rule', () => {
  it.each([
    ['to the first place', 2, 0, ['c', 'a', 'b']],
    ['to the last place', 0, 2, ['b', 'c', 'a']],
  ])('[web-541] takes it %s', (_, from, to, expected) => {
    expect(moveRule(RULES, from, to)).toEqual(expected);
  });

  it.each([
    ['its own place', 1, 1],
    ['before the first', 0, -1],
    ['after the last', 2, 3],
  ])('[web-541] leaves the order as it is when the target is %s', (_, from, to) => {
    expect(moveRule(RULES, from, to)).toBe(RULES);
  });
});
