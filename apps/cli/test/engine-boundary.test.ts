import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const CLAUDE_FOLDER = path.join(SRC, 'worker', 'engines', 'claude') + path.sep;
const SPELLINGS = ["'claude'", '"claude"', '`claude '];

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('the engine boundary', () => {
  it('[cli-150] only the Claude engine folder spells the program name', () => {
    const offenders = sources(SRC)
      .filter((file) => !file.startsWith(CLAUDE_FOLDER))
      .filter((file) => {
        const text = readFileSync(file, 'utf8');
        return SPELLINGS.some((spelling) => text.includes(spelling));
      })
      .map((file) => path.relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
