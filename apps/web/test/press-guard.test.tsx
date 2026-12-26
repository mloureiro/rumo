import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { usePressGuard } from '../src/components/index.js';

const pointer = { detail: 1 };
const key = { detail: 0 };

let now = 0;

const guarded = () =>
  renderHook((shown: string) => usePressGuard(shown), { initialProps: 'needsMe' });

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('usePressGuard', () => {
  it('[web-602] lets a pointer click through while nothing has changed', () => {
    const { result, rerender } = guarded();
    rerender('needsMe');

    expect(result.current(pointer)).toBe(false);
  });

  it('[web-602] blocks a pointer click for 500 ms after the change', () => {
    const { result, rerender } = guarded();
    rerender('running');

    now += 499;
    expect(result.current(pointer)).toBe(true);
    now += 1;
    expect(result.current(pointer)).toBe(false);
  });

  it('[web-602] lets a click from a key through right after the change', () => {
    const { result, rerender } = guarded();
    rerender('running');

    expect(result.current(key)).toBe(false);
  });
});
