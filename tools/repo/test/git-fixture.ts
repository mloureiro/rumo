import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const run = (root: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@localhost', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();

export function write(root: string, file: string, content: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

export function commit(root: string, file: string, content = file): void {
  write(root, file, content);
  run(root, 'add', '.');
  run(root, 'commit', '-q', '-m', `Change ${file}`);
}

export function emptyRepository(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'repo-tools-'));
  run(root, 'init', '-q', '-b', 'main');
  return root;
}
