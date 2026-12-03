import { describe, expect, it } from 'vitest';

import { sliceShift } from '../src/routes/board/slice-shift.js';

describe('sliceShift', () => {
  it('is 0 for a slice at the board edge, which opens wholly rightwards', () => {
    expect(sliceShift({ openWidth: 372, sliceWidth: 93, offsetLeft: 0 })).toBe(0);
  });

  it('opens wholly leftwards when the board to its left is wider than the growth', () => {
    expect(sliceShift({ openWidth: 372, sliceWidth: 93, offsetLeft: 1155 })).toBe(279);
  });

  it('stops at the board edge: a rail and one gap to the left shift it 52 px', () => {
    expect(sliceShift({ openWidth: 514, sliceWidth: 128, offsetLeft: 52 })).toBe(52);
  });

  it('never shifts a column that opens no wider than its slice', () => {
    expect(sliceShift({ openWidth: 93, sliceWidth: 93, offsetLeft: 400 })).toBe(0);
  });
});
