import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  THEME_ATTRIBUTE,
  THEME_SETTING,
  paintFromMirror,
  readMirror,
  resolveTheme,
  syncTheme,
  writeMirror,
} from '../src/theme/index.js';

const attribute = (): string | null => document.documentElement.getAttribute(THEME_ATTRIBUTE);

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
});

afterEach(() => {
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
});

describe('resolveTheme', () => {
  it.each([
    ['a known id', 'n1', 'n1'],
    ['an unknown id', 'neon', 'n2'],
    ['a missing value', undefined, 'n2'],
    ['a value of the wrong type', 3, 'n2'],
  ])('resolves %s', (_name, value, expected) => {
    expect(resolveTheme(value)).toBe(expected);
  });
});

describe('syncTheme', () => {
  it('sets the attribute and the mirror from the settings value', () => {
    syncTheme({ appearance: { theme: 'n1' } });
    expect(attribute()).toBe('n1');
    expect(readMirror()).toBe('n1');
  });

  it('reads the dotted settings path as well as the nested one', () => {
    syncTheme({ [THEME_SETTING]: 'p3' });
    expect(attribute()).toBe('p3');
  });

  it('removes the attribute for the default theme', () => {
    syncTheme({ appearance: { theme: 'n1' } });
    syncTheme({ appearance: { theme: 'n2' } });
    expect(attribute()).toBeNull();
    expect(readMirror()).toBe('n2');
  });

  it('renders an unknown stored id as the default', () => {
    syncTheme({ appearance: { theme: 'neon' } });
    expect(attribute()).toBeNull();
  });

  it('keeps the mirror theme while the settings document is not available', () => {
    writeMirror('p1');
    paintFromMirror();
    syncTheme(undefined);
    expect(attribute()).toBe('p1');
    expect(readMirror()).toBe('p1');
  });
});

describe('paintFromMirror', () => {
  it('paints the mirrored theme before the settings document loads', () => {
    writeMirror('n3');
    paintFromMirror();
    expect(attribute()).toBe('n3');
  });

  it('leaves the default theme with no attribute when nothing is mirrored', () => {
    paintFromMirror();
    expect(attribute()).toBeNull();
  });
});
