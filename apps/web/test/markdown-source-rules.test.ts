import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', 'src');

const sources = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });

const relative = (files: readonly string[]): readonly string[] =>
  files.map((file) => file.slice(SRC.length + 1));

describe('highlighter loading', () => {
  it('[web-646] is imported by one module only, which is reached only through a dynamic import', () => {
    const files = sources(SRC);

    const importers = files.filter((file) =>
      /from 'lowlight'|import\('lowlight'\)/.test(readFileSync(file, 'utf8')),
    );
    expect(relative(importers)).toEqual([join('components', 'markdown', 'HighlightedCode.tsx')]);

    const reachers = files.filter((file) =>
      readFileSync(file, 'utf8').includes('HighlightedCode.js'),
    );
    expect(relative(reachers)).toEqual([join('components', 'markdown', 'CodeBlock.tsx')]);
    const reach = readFileSync(reachers[0] as string, 'utf8');
    expect(reach).toMatch(/import\('\.\/HighlightedCode\.js'\)/);
    expect(reach).not.toMatch(/from '\.\/HighlightedCode\.js'/);
  });
});
