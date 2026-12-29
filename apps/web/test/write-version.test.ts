import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CONTRACT } from '@rumo/contract';
import { afterEach, describe, expect, it } from 'vitest';

import { writeVersion } from '../scripts/write-version.js';
import { PART_VERSION } from '../src/version.js';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function part(): string {
  const root = mkdtempSync(join(tmpdir(), 'web-version-'));
  folders.push(root);
  mkdirSync(join(root, 'dist'));
  mkdirSync(join(root, 'node_modules/@rumo/contract'), { recursive: true });
  writeFileSync(join(root, 'node_modules/@rumo/contract/package.json'), '{"version":"1.14.0"}');
  return root;
}

const written = (root: string): unknown =>
  JSON.parse(readFileSync(join(root, 'dist/version.json'), 'utf8'));

const git = (root: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@localhost', ...args], {
    cwd: root,
    encoding: 'utf8',
  }).trim();

describe('the version file of the build', () => {
  it('[repo-016] carries the commit and the contract version', () => {
    const root = part();
    git(root, 'init', '-q');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'Start');
    writeVersion(root);
    expect(written(root)).toEqual({
      version: PART_VERSION,
      contract: CONTRACT,
      contractVersion: '1.14.0',
      commit: git(root, 'rev-parse', 'HEAD'),
    });
  });

  it('[repo-016] leaves the commit out where there is no repository', () => {
    const root = part();
    writeVersion(root);
    expect(written(root)).not.toHaveProperty('commit');
  });
});
