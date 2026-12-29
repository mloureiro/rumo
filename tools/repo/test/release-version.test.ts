import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { releaseVersion } from '../src/release-version.js';
import { commit, emptyRepository, run } from './git-fixture.js';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function threeCommitsOnMain(): string {
  const root = emptyRepository();
  folders.push(root);
  commit(root, 'one');
  run(root, 'checkout', '-q', '-b', 'side');
  commit(root, 'two');
  commit(root, 'three');
  run(root, 'checkout', '-q', 'main');
  commit(root, 'four');
  run(root, 'merge', '-q', '--no-ff', '-m', 'Merge side', 'side');
  return root;
}

describe('the release number', () => {
  it('[repo-014] is the major and minor of the manifest and the first-parent commit count', () => {
    const root = threeCommitsOnMain();
    expect(releaseVersion(root, '0.0.0')).toBe('0.0.3');
    expect(releaseVersion(root, '0.1.0')).toBe('0.1.3');
  });

  it('[repo-014] is refused in a shallow checkout', () => {
    const origin = threeCommitsOnMain();
    const shallow = mkdtempSync(path.join(tmpdir(), 'repo-tools-shallow-'));
    folders.push(shallow);
    run(origin, 'clone', '-q', '--depth', '1', `file://${origin}`, shallow);
    expect(() => releaseVersion(shallow, '0.0.0')).toThrow(/shallow/);
  });
});
