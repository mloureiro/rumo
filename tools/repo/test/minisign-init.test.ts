import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { write } from './git-fixture.js';

const SCRIPT = fileURLToPath(new URL('../../../scripts/keys/minisign-init.sh', import.meta.url));
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const KEYS = {
  cli: { public: 'apps/cli/update-key.pub', secret: 'home/.minisign/minisign.key' },
  publish: { public: 'apps/server-app/update-key.pub', secret: 'home/.minisign/rumo-publish.key' },
};

function checkout(): { root: string; init: (...args: string[]) => ReturnType<typeof spawnSync> } {
  const root = mkdtempSync(path.join(tmpdir(), 'keys-'));
  folders.push(root);
  cpSync(SCRIPT, path.join(root, 'scripts/keys/minisign-init.sh'));
  write(
    root,
    'bin/minisign',
    '#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  case "$1" in -p|-s) mkdir -p "$(dirname "$2")"; echo new > "$2" ;; esac\n  shift\ndone\n',
  );
  chmodSync(path.join(root, 'bin/minisign'), 0o755);
  write(root, 'apps/cli/.keep', '');
  write(root, 'apps/server-app/.keep', '');
  const env = { PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, HOME: path.join(root, 'home') };
  return {
    root,
    init: (...args) =>
      spawnSync('sh', [path.join(root, 'scripts/keys/minisign-init.sh'), ...args], {
        env,
        encoding: 'utf8',
      }),
  };
}

describe('the key script', () => {
  it('[repo-021] creates the publish pair apart from the CLI pair and names the two secrets', () => {
    const { root, init } = checkout();
    write(root, KEYS.cli.public, 'cli public');
    write(root, KEYS.cli.secret, 'cli secret');

    const result = init('publish');

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('gh secret set PUBLISH_MINISIGN_KEY');
    expect(result.stdout).toContain('gh secret set PUBLISH_MINISIGN_PASSWORD');
    expect(existsSync(path.join(root, KEYS.publish.public))).toBe(true);
    expect(existsSync(path.join(root, KEYS.publish.secret))).toBe(true);
    expect(readFileSync(path.join(root, KEYS.cli.public), 'utf8')).toBe('cli public');
    expect(readFileSync(path.join(root, KEYS.cli.secret), 'utf8')).toBe('cli secret');
  });

  it.each([
    ['cli', 'public'],
    ['cli', 'secret'],
    ['publish', 'public'],
    ['publish', 'secret'],
  ] as const)('[repo-021] refuses to overwrite the %s %s key', (kind, half) => {
    const { root, init } = checkout();
    write(root, KEYS[kind][half], 'kept');

    const result = init(kind);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('refusing to overwrite');
    expect(readFileSync(path.join(root, KEYS[kind][half]), 'utf8')).toBe('kept');
  });
});
