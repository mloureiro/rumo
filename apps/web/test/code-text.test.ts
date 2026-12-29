import { describe, expect, it } from 'vitest';

import {
  copyText,
  languageOf,
  textOf,
  type PreNode,
} from '../src/components/markdown/code-text.js';

const pre = (className: readonly string[] | undefined, value: string): PreNode => ({
  type: 'element',
  tagName: 'pre',
  properties: {},
  children: [
    {
      type: 'element',
      tagName: 'code',
      properties: className === undefined ? {} : { className: [...className] },
      children: [{ type: 'text', value }],
    },
  ],
});

describe('copyText', () => {
  it('[web-645] drops exactly one trailing line break and keeps inner blank lines', () => {
    expect(copyText('a\n\nb\n')).toBe('a\n\nb');
    expect(copyText('a\n\n')).toBe('a\n');
    expect(copyText('a')).toBe('a');
    expect(copyText('')).toBe('');
  });
});

describe('languageOf', () => {
  it('[web-645] reads the language class and nothing else', () => {
    expect(languageOf(pre(['language-ts'], 'x'))).toBe('ts');
    expect(languageOf(pre(['other', 'language-sh'], 'x'))).toBe('sh');
    expect(languageOf(pre(['other'], 'x'))).toBeNull();
    expect(languageOf(pre(undefined, 'x'))).toBeNull();
  });
});

describe('textOf', () => {
  it('[web-645] joins the text of the code element', () => {
    expect(textOf(pre(undefined, 'a\nb\n'))).toBe('a\nb\n');
  });
});
