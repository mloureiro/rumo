import { describe, expect, it } from 'vitest';

import { inlineVersionLabel, versionLabel } from '../src/version-label.js';

describe('versionLabel', () => {
  it('[web-272] reads development build for 0.0.0 with the short commit when one is known', () => {
    expect(versionLabel('0.0.0', 'eb1f21999aabbcc')).toBe('development build (eb1f219)');
  });

  it('[web-272] reads development build alone when no commit is known', () => {
    expect(versionLabel('0.0.0', null)).toBe('development build');
    expect(versionLabel('0.0.0', '')).toBe('development build');
  });

  it('[web-272] the inline label has no inner parentheses', () => {
    expect(inlineVersionLabel('0.0.0', 'eb1f21999aabbcc')).toBe('development build eb1f219');
    expect(inlineVersionLabel('0.0.0', null)).toBe('development build');
    expect(inlineVersionLabel('1.2.0', 'eb1f219')).toBe('1.2.0');
  });

  it('[web-272] leaves a real version as it is', () => {
    expect(versionLabel('1.2.0', 'eb1f219')).toBe('1.2.0');
  });
});
