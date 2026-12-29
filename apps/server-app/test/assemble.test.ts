import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assemble, type Sources } from '../scripts/assemble.ts';
import { LAYOUT } from '../scripts/layout.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function inputs(): { sources: Sources; out: string } {
  const root = mkdtempSync(join(tmpdir(), 'server-app-assemble-'));
  folders.push(root);
  const file = (name: string, content: string): string => {
    const target = join(root, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    return target;
  };
  file('web/index.html', '<!doctype html>');
  return {
    sources: {
      api: file('rumo-api', 'api'),
      cli: file('rumo', 'cli'),
      keychainHelper: file('rumo-keychain', 'helper'),
      updater: file('rumo-updater', 'updater'),
      updateKey: join(root, 'update-key.pub'),
      web: join(root, 'web'),
      migrations: file('journal.json', '{"entries":[{"tag":"0001_first"}]}'),
      apiManifest: file('api.json', '{"version":"0.0.7"}'),
      cliManifest: file('cli.json', '{"version":"0.0.7"}'),
      contractManifest: file('contract.json', '{"version":"1.14.0"}'),
    },
    out: join(root, 'resources'),
  };
}

const read = (out: string, relative: string): string => readFileSync(join(out, relative), 'utf8');

describe('the build identity in the bundle', () => {
  it('[server-app-111] holds the commit and the contract version beside the API version', async () => {
    const { sources, out } = inputs();
    await assemble({ sources, out, sign: false, commit: 'a'.repeat(40) });
    expect(read(out, LAYOUT.apiCommit)).toBe(`${'a'.repeat(40)}\n`);
    expect(read(out, LAYOUT.apiContractVersion)).toBe('1.14.0\n');
    expect(read(out, LAYOUT.apiVersion)).toBe('0.0.7\n');
  });

  it('[server-app-111] has no commit file when the commit is not known', async () => {
    const { sources, out } = inputs();
    await assemble({ sources, out, sign: false, commit: null });
    expect(existsSync(join(out, LAYOUT.apiCommit))).toBe(false);
  });
});

describe('the Keychain helper in the bundle', () => {
  it('[server-app-117] is copied as an executable beside the other programs', async () => {
    const { sources, out } = inputs();
    await assemble({ sources, out, sign: false, commit: null });
    expect(read(out, LAYOUT.keychainHelper)).toBe('helper');
    expect(statSync(join(out, LAYOUT.keychainHelper)).mode & 0o111).not.toBe(0);
  });

  it('[server-app-125] carries the publish key once the repository has one, and builds without it', async () => {
    const { sources, out } = inputs();
    await assemble({ sources, out, sign: false, commit: null });
    expect(existsSync(join(out, LAYOUT.updateKey))).toBe(false);
    writeFileSync(sources.updateKey, 'the public key');
    await assemble({ sources, out, sign: false, commit: null });
    expect(read(out, 'update-key.pub')).toBe('the public key');
  });
});

describe('the updater in the bundle', () => {
  it('[server-app-148] is copied as an executable beside the other programs', async () => {
    const { sources, out } = inputs();
    await assemble({ sources, out, sign: false, commit: null });
    expect(read(out, LAYOUT.updater)).toBe('updater');
    expect(statSync(join(out, LAYOUT.updater)).mode & 0o111).not.toBe(0);
  });
});
