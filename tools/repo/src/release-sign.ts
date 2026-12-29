import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { CHECKSUMS_FILE } from './release-manifest.ts';

export interface SigningSecrets {
  readonly key: string;
  readonly password: string;
}

export function requireSecrets(secrets: SigningSecrets): void {
  const missing = [
    ...(secrets.key === '' ? ['PUBLISH_MINISIGN_KEY'] : []),
    ...(secrets.password === '' ? ['PUBLISH_MINISIGN_PASSWORD'] : []),
  ];
  if (missing.length > 0)
    throw new Error(
      `the publish key is in the repository but the secret ${missing.join(' and ')} is missing`,
    );
}

export function signChecksums(
  publicKey: string,
  folder: string,
  tag: string,
  secrets: SigningSecrets,
): boolean {
  if (!existsSync(publicKey)) return false;
  requireSecrets(secrets);
  const work = mkdtempSync(path.join(tmpdir(), 'publish-key-'));
  const checksums = path.join(folder, CHECKSUMS_FILE);
  try {
    const secretKey = path.join(work, 'minisign.key');
    writeFileSync(secretKey, `${secrets.key.trimEnd()}\n`, { mode: 0o600 });
    execFileSync('minisign', ['-S', '-s', secretKey, '-m', checksums, '-t', tag], {
      input: `${secrets.password}\n`,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    // A secret that does not match the committed public key would publish releases every client refuses.
    execFileSync('minisign', ['-V', '-p', publicKey, '-m', checksums], { stdio: 'pipe' });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return true;
}
