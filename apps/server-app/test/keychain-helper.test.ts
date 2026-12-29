import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PART_ROOT } from '../scripts/layout.ts';

const SOURCES = ['core/src/keychain_protocol.rs', 'core/src/bin/rumo-keychain.rs'];
const DEPENDENCIES = [
  'core-foundation',
  'core-foundation-sys',
  'security-framework',
  'security-framework-sys',
];
const FROZEN = '8c4d6892f562a23bf5497d815221a01eb55c3b64133ea51161c9ee2dec8cbdb4';
const COST = [
  'rumo-keychain is built from something that changed.',
  'An installed copy is never replaced while its version stays, so this change reaches no existing install.',
  'Raising VERSION so that it does reach them makes macOS ask the owner again for every Keychain item,',
  'and needs a move of the items to the new helper.',
  'Undo the change, or decide that cost and then update the hash here.',
].join(' ');

const read = (relative: string): string =>
  readFileSync(path.join(PART_ROOT, 'src-tauri', relative), 'utf8');

function lockedVersion(lock: string, name: string): string {
  const versions = [...lock.matchAll(/name = "([^"]+)"\nversion = "([^"]+)"/g)]
    .filter((match) => match[1] === name)
    .map((match) => match[2]);
  expect(versions, `Cargo.lock entries of ${name}`).not.toHaveLength(0);
  return `${name} ${versions.join(' ')}`;
}

describe('the Keychain helper', () => {
  it('[server-app-118] is built from the same sources and libraries as the installed copies', () => {
    const lock = read('Cargo.lock');
    const hash = createHash('sha256');
    for (const source of SOURCES) hash.update(read(source));
    for (const name of DEPENDENCIES) hash.update(lockedVersion(lock, name));
    expect(hash.digest('hex'), COST).toBe(FROZEN);
  });
});
