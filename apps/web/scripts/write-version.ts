import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTRACT } from '@rumo/contract';

import { PART_VERSION } from '../src/version.js';

function headOf(directory: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

export function writeVersion(partRoot: string): void {
  const contract = JSON.parse(
    readFileSync(path.join(partRoot, 'node_modules/@rumo/contract/package.json'), 'utf8'),
  ) as { version: string };
  const commit = headOf(partRoot);
  const document = {
    version: PART_VERSION,
    contract: CONTRACT,
    contractVersion: contract.version,
    ...(commit === null ? {} : { commit }),
  };
  writeFileSync(path.join(partRoot, 'dist/version.json'), `${JSON.stringify(document)}\n`);
}

if (import.meta.main) writeVersion(fileURLToPath(new URL('..', import.meta.url)));
