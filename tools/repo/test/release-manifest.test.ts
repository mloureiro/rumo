import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeReleaseManifest } from '../src/release-manifest.js';
import { emptyRepository, write } from './git-fixture.js';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const sha256 = (content: string): string => createHash('sha256').update(content).digest('hex');

const BUILT = { version: '0.0.7', commit: 'abc123', contract: 1, contractVersion: '1.14.0' };

function checkout(built: object = BUILT): { root: string; out: string } {
  const root = emptyRepository();
  folders.push(root);
  write(root, 'apps/web/dist/version.json', JSON.stringify(built));
  write(root, 'apps/server-app/src-tauri/resources/api/schema-version', '0015_follow_up_start\n');
  const helper = 'apps/server-app/src-tauri/core/src/keychain_protocol.rs';
  write(root, helper, '// helper\npub const VERSION: u32 = 3;\n');
  write(root, 'release/rumo-web.zip', 'web bytes');
  write(root, 'release/rumo-server-app.zip', 'app bytes');
  return { root, out: path.join(root, 'release') };
}

describe('the files of a release', () => {
  it.each([
    ['server-app', 'rumo-server-app.zip', 'app bytes', '0015_follow_up_start'],
    ['web', 'rumo-web.zip', 'web bytes', null],
  ] as const)(
    '[repo-018] describes the %s and sums its archive and its description',
    (part, archive, bytes, schemaVersion) => {
      const { root, out } = checkout();
      writeReleaseManifest(root, part, '0.0.7', out);

      const manifest = readFileSync(path.join(out, 'release.json'), 'utf8');
      expect(JSON.parse(manifest)).toEqual({
        part,
        ...BUILT,
        schemaVersion,
        ...(part === 'server-app' ? { keychainHelper: 3 } : {}),
      });
      expect(readFileSync(path.join(out, 'SHA256SUMS'), 'utf8')).toBe(
        `${sha256(bytes)}  ${archive}\n${sha256(manifest)}  release.json\n`,
      );
    },
  );

  it('[repo-018] reads the version of the Keychain helper from the real source', () => {
    const { root, out } = checkout();
    const relative = 'apps/server-app/src-tauri/core/src/keychain_protocol.rs';
    const real = path.join(import.meta.dirname, '../../..', relative);
    write(root, relative, readFileSync(real, 'utf8'));
    expect(writeReleaseManifest(root, 'server-app', '0.0.7', out).keychainHelper).toBeGreaterThan(
      0,
    );
  });

  it.each([
    ['another version', { ...BUILT, version: '0.0.6' }, /is 0\.0\.6, not 0\.0\.7/],
    ['no commit', { ...BUILT, commit: undefined }, /lacks the commit/],
  ])('[repo-018] refuses a build that has %s', (_, built, reason) => {
    const { root, out } = checkout(built);
    expect(() => writeReleaseManifest(root, 'web', '0.0.7', out)).toThrow(reason);
  });
});
