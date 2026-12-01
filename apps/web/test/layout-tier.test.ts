import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useCompactShell, useLayoutTier } from '../src/components/layout-tier.js';
import { media } from './setup.js';

describe('layout tier', () => {
  it.each([
    [375, 'phone', true],
    [767, 'phone', true],
    [768, 'tablet', true],
    [1199, 'tablet', true],
    [1200, 'desktop', false],
    [1280, 'desktop', false],
  ] as const)('%ipx is the %s tier', (width, tier, compact) => {
    media.width = width;
    expect(renderHook(() => useLayoutTier()).result.current).toBe(tier);
    expect(renderHook(() => useCompactShell()).result.current).toBe(compact);
  });
});
