import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { PublishedPart } from './publish-plan.ts';

export interface ReleaseManifest {
  readonly part: PublishedPart;
  readonly version: string;
  readonly commit: string;
  readonly contract: number;
  readonly contractVersion: string;
  readonly schemaVersion: string | null;
  // The server app's Keychain helper. An installed app with an older one does not update by itself.
  readonly keychainHelper?: number;
}

export const ARCHIVES: Record<PublishedPart, string> = {
  'server-app': 'rumo-server-app.zip',
  web: 'rumo-web.zip',
};
export const MANIFEST_FILE = 'release.json';
export const CHECKSUMS_FILE = 'SHA256SUMS';

const BUILT_VERSION_FILE = 'apps/web/dist/version.json';
const SCHEMA_VERSION_FILE = 'apps/server-app/src-tauri/resources/api/schema-version';
const HELPER_FILE = 'apps/server-app/src-tauri/core/src/keychain_protocol.rs';

function helperVersion(root: string): number {
  const found = /^pub const VERSION: u32 = (\d+);$/m.exec(
    readFileSync(path.join(root, HELPER_FILE), 'utf8'),
  );
  if (found === null) throw new Error(`${HELPER_FILE} does not state the helper's VERSION`);
  return Number(found[1]);
}

export const sha256Of = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

export function writeReleaseManifest(
  root: string,
  part: PublishedPart,
  version: string,
  folder: string,
): ReleaseManifest {
  const built = JSON.parse(readFileSync(path.join(root, BUILT_VERSION_FILE), 'utf8')) as {
    version?: string;
    commit?: string;
    contract?: number;
    contractVersion?: string;
  };
  if (built.version !== version)
    throw new Error(`${BUILT_VERSION_FILE} is ${built.version}, not ${version}`);
  const { commit, contract, contractVersion } = built;
  if (commit === undefined || contract === undefined || contractVersion === undefined)
    throw new Error(`${BUILT_VERSION_FILE} lacks the commit or the contract it was built from`);
  const manifest: ReleaseManifest = {
    part,
    version,
    commit,
    contract,
    contractVersion,
    schemaVersion:
      part === 'server-app'
        ? readFileSync(path.join(root, SCHEMA_VERSION_FILE), 'utf8').trim()
        : null,
    ...(part === 'server-app' ? { keychainHelper: helperVersion(root) } : {}),
  };
  writeFileSync(path.join(folder, MANIFEST_FILE), `${JSON.stringify(manifest)}\n`);
  const sums = [ARCHIVES[part], MANIFEST_FILE]
    .map((name) => `${sha256Of(path.join(folder, name))}  ${name}\n`)
    .join('');
  writeFileSync(path.join(folder, CHECKSUMS_FILE), sums);
  return manifest;
}

if (import.meta.main) {
  const [part, version, folder] = process.argv.slice(2);
  if ((part !== 'server-app' && part !== 'web') || version === undefined || folder === undefined)
    throw new Error('usage: release-manifest <server-app|web> <version> <folder>');
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  console.log(JSON.stringify(writeReleaseManifest(root, part, version, path.resolve(folder))));
}
