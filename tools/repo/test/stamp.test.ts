import { cpSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { stamp } from '../src/stamp.js';
import { emptyRepository, run, write } from './git-fixture.js';

const repository = fileURLToPath(new URL('../../..', import.meta.url));
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const COMMON = ['package.json', 'CHANGELOG.md', 'src/version.ts', 'scripts'];
const STAMPED_PARTS = ['api', 'cli', 'web', 'server-app'];
const CARGO = ['src-tauri/Cargo.toml', 'src-tauri/core/Cargo.toml', 'src-tauri/Cargo.lock'];

function checkout(): string {
  const root = emptyRepository();
  folders.push(root);
  const copy = (file: string): void =>
    cpSync(path.join(repository, file), path.join(root, file), { recursive: true });
  for (const part of STAMPED_PARTS) for (const file of COMMON) copy(`apps/${part}/${file}`);
  for (const file of CARGO) copy(`apps/server-app/${file}`);
  copy('apps/cli/src');
  symlinkSync(
    path.join(repository, 'apps/cli/node_modules'),
    path.join(root, 'apps/cli/node_modules'),
  );
  write(root, '.gitignore', 'node_modules\n');
  run(root, 'add', '.');
  run(root, 'commit', '-q', '-m', 'Copy the parts');
  return root;
}

describe('stamping a version', () => {
  it(
    '[repo-014] writes it into the API, the CLI, the web and the server app',
    { timeout: 30_000 },
    () => {
      const root = checkout();
      stamp(root, '0.0.900');

      const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');
      for (const part of STAMPED_PARTS) {
        expect(JSON.parse(read(`apps/${part}/package.json`))).toMatchObject({ version: '0.0.900' });
        expect(read(`apps/${part}/src/version.ts`)).toContain("PART_VERSION = '0.0.900'");
      }
      expect(read('apps/server-app/src-tauri/Cargo.toml')).toContain('version = "0.0.900"');
      expect(run(root, 'rev-list', '--count', 'HEAD')).toBe('1');
    },
  );
});
