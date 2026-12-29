import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signChecksums } from '../src/release-sign.js';
import { fakeMinisign } from './release-files.js';

const folders: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const SECRETS = { key: 'untrusted comment: key\nRWQbytes', password: 'open sesame' };

function release(): { folder: string; publicKey: string } {
  const folder = mkdtempSync(path.join(tmpdir(), 'release-'));
  folders.push(folder);
  writeFileSync(path.join(folder, 'SHA256SUMS'), 'sum  file\n');
  return { folder, publicKey: path.join(folder, 'update-key.pub') };
}

function fake(): string {
  const { bin, calls } = fakeMinisign();
  folders.push(bin);
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
  return calls;
}

describe('signing a release', () => {
  it('[repo-019] does nothing while the repository has no public key', () => {
    const calls = fake();
    const { folder, publicKey } = release();
    expect(signChecksums(publicKey, folder, 'web-v0.0.7', { key: '', password: '' })).toBe(false);
    expect(existsSync(calls)).toBe(false);
  });

  it.each([
    ['PUBLISH_MINISIGN_KEY', { ...SECRETS, key: '' }],
    ['PUBLISH_MINISIGN_PASSWORD', { ...SECRETS, password: '' }],
  ])('[repo-019] fails when %s is missing', (name, secrets) => {
    fake();
    const { folder, publicKey } = release();
    writeFileSync(publicKey, 'public');
    expect(() => signChecksums(publicKey, folder, 'web-v0.0.7', secrets)).toThrow(name);
  });

  it('[repo-019] signs with the tag, checks the signature and passes the password on stdin', () => {
    const calls = fake();
    const { folder, publicKey } = release();
    writeFileSync(publicKey, 'public');
    expect(signChecksums(publicKey, folder, 'web-v0.0.7', SECRETS)).toBe(true);

    const [sign, stdin, verify] = readFileSync(calls, 'utf8').split('\n');
    expect(sign).toMatch(/^-S -s \S+ -m \S+SHA256SUMS -t web-v0\.0\.7$/);
    expect(sign).not.toContain('sesame');
    expect(stdin).toBe('stdin open sesame');
    expect(verify).toBe(`-V -p ${publicKey} -m ${path.join(folder, 'SHA256SUMS')}`);
    expect(existsSync(sign!.split(' ')[2]!)).toBe(false);
  });

  it.skipIf(spawnSync('minisign', ['-v']).status !== 0)(
    '[repo-019] makes a signature the real minisign accepts, from a throwaway pair',
    () => {
      const { folder, publicKey } = release();
      const secretKey = path.join(folder, 'throwaway.key');
      execFileSync('minisign', ['-G', '-p', publicKey, '-s', secretKey], {
        input: `${SECRETS.password}\n${SECRETS.password}\n`,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const key = readFileSync(secretKey, 'utf8');
      expect(signChecksums(publicKey, folder, 'web-v0.0.7', { ...SECRETS, key })).toBe(true);
      expect(readFileSync(path.join(folder, 'SHA256SUMS.minisig'), 'utf8')).toContain(
        'trusted comment: web-v0.0.7',
      );
    },
    30_000,
  );
});
