import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PARTS } from './parts.ts';

const MANIFEST_VERSION = /^(\d+)\.(\d+)\.\d+$/;

export const git = (root: string, args: readonly string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

export function releaseVersion(root: string, manifestVersion: string): string {
  const match = MANIFEST_VERSION.exec(manifestVersion);
  if (match === null) throw new Error(`"${manifestVersion}" is not a version like 1.0.0`);
  if (git(root, ['rev-parse', '--is-shallow-repository']) === 'true')
    throw new Error(
      'the checkout is shallow, so its commits cannot be counted: fetch the whole history',
    );
  const commits = git(root, ['rev-list', '--count', '--first-parent', 'HEAD']);
  return `${match[1]}.${match[2]}.${commits}`;
}

export function partReleaseVersion(root: string, part: string): string {
  const rule = PARTS.find((candidate) => candidate.name === part);
  if (rule === undefined) throw new Error(`there is no part called "${part}"`);
  const manifest = JSON.parse(
    readFileSync(path.join(root, rule.directory, 'package.json'), 'utf8'),
  ) as { version: string };
  return releaseVersion(root, manifest.version);
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  console.log(partReleaseVersion(root, process.argv[2] ?? 'server-app'));
}
