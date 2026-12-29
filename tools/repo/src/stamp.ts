import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { git, partReleaseVersion } from './release-version.ts';

const RELEASE_SCRIPTS: readonly (readonly [string, ...string[]])[] = [
  ['apps/api/scripts/release.ts'],
  ['apps/cli/scripts/release.ts', '--no-build'],
  ['apps/web/scripts/release.ts'],
  ['apps/server-app/scripts/release.ts'],
];

export function stamp(root: string, version: string): void {
  // A release script reached through a symlinked path does not see itself as the entry point and writes nothing.
  const checkout = realpathSync(root);
  const notes = `Built from ${git(checkout, ['rev-parse', 'HEAD'])}.`;
  for (const [script, ...flags] of RELEASE_SCRIPTS) {
    execFileSync(
      process.execPath,
      [path.join(checkout, script), version, '--notes', notes, ...flags],
      { cwd: checkout, stdio: 'pipe' },
    );
  }
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const version = process.argv[2] ?? partReleaseVersion(root, 'server-app');
  stamp(root, version);
  console.log(version);
}
