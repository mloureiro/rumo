import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishRelease, type Publication } from '../src/publish-release.js';
import { fakeMinisign } from './release-files.js';

const folders: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const COMMIT = 'f'.repeat(40);
const sha256 = (content: string): string => createHash('sha256').update(content).digest('hex');

function built(version: string, parts: readonly string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'publish-'));
  folders.push(root);
  for (const part of parts) {
    const folder = path.join(root, part);
    mkdirSync(folder);
    const manifest = JSON.stringify({ part, version, commit: COMMIT });
    writeFileSync(path.join(folder, 'release.json'), manifest);
    writeFileSync(path.join(folder, 'app.zip'), part);
    writeFileSync(
      path.join(folder, 'SHA256SUMS'),
      `${sha256(part)}  app.zip\n${sha256(manifest)}  release.json\n`,
    );
  }
  return root;
}

interface Listed {
  id: number;
  tag_name: string;
  draft: boolean;
}

function github(tags: string[] = [], releases: Listed[] = []) {
  const writes: string[] = [];
  const gh = (args: readonly string[]): string => {
    const [command, second] = args;
    if (command === 'api' && second === '--paginate') {
      const url = args[2]!;
      const prefix = /matching-refs\/tags\/(.+)$/.exec(url)?.[1];
      return prefix === undefined
        ? releases.map((release) => JSON.stringify(release)).join('\n')
        : tags
            .filter((tag) => tag.startsWith(prefix))
            .map((tag) => `refs/tags/${tag}`)
            .join('\n');
    }
    const action = command === 'api' ? args.slice(1) : args.slice(1, 3);
    writes.push(action.join(' '));
    if (second === 'edit') {
      tags.push(args[2]!);
      releases.push({ id: releases.length + 100, tag_name: args[2]!, draft: false });
    }
    return '';
  };
  return { gh, writes };
}

function publication(gh: Publication['gh'], folder: string, extra: Partial<Publication> = {}) {
  return {
    gh,
    repository: 'owner/name',
    commit: COMMIT,
    folder,
    publicKey: path.join(folder, 'no-key.pub'),
    secrets: { key: '', password: '' },
    log: () => {},
    ...extra,
  };
}

describe('publishing', () => {
  it('[repo-020] creates each release as a draft with its files, then makes it public', () => {
    const { gh, writes } = github();
    const folder = built('0.0.7', ['server-app', 'web']);
    publishRelease(publication(gh, folder));
    expect(writes).toEqual([
      'create server-app-v0.0.7',
      'edit server-app-v0.0.7',
      'create web-v0.0.7',
      'edit web-v0.0.7',
    ]);
  });

  it('[repo-020] uploads every file of the part into the draft of that commit', () => {
    const calls: (readonly string[])[] = [];
    const { gh } = github();
    const folder = built('0.0.7', ['web']);
    publishRelease(publication((args) => (calls.push(args), gh(args)), folder));
    const create = calls.find((args) => args[1] === 'create')!;
    expect(create.slice(3, 6)).toEqual(
      ['SHA256SUMS', 'app.zip', 'release.json'].map((name) => path.join(folder, 'web', name)),
    );
    expect(create.join(' ')).toContain(`--draft --target ${COMMIT}`);
    expect(calls.find((args) => args[1] === 'edit')).toContain('--latest=false');
  });

  it('[repo-020] removes every draft that failed runs left of the part it publishes', () => {
    const draft = (id: number, tag_name: string): Listed => ({ id, tag_name, draft: true });
    const { gh, writes } = github(
      [],
      [
        draft(1, 'web-v0.0.6'),
        draft(2, 'web-v0.0.7'),
        draft(3, 'server-app-v0.0.6'),
        draft(4, 'web-v0.0.6-notes'),
        draft(5, 'cli-v0.0.6'),
        { id: 6, tag_name: 'web-v0.0.5', draft: false },
      ],
    );
    publishRelease(publication(gh, built('0.0.7', ['web'])));
    expect(writes.filter((write) => write.startsWith('-X DELETE'))).toEqual([
      '-X DELETE repos/owner/name/releases/1',
      '-X DELETE repos/owner/name/releases/2',
    ]);
  });

  it.each([
    ['is published already', 'web-v0.0.7'],
    ['is older than the newest release', 'web-v0.0.8'],
  ])('[repo-020] changes nothing when the version %s', (_, tag) => {
    const { gh, writes } = github([tag], [{ id: 1, tag_name: tag, draft: false }]);
    publishRelease(publication(gh, built('0.0.7', ['web'])));
    expect(writes).toEqual([]);
  });

  it('[repo-020] deletes what fell out of the newest 20, and no other tag', () => {
    const old = Array.from({ length: 20 }, (_, index) => `web-v0.0.${index + 1}`);
    const releases = old.map((tag, id) => ({ id, tag_name: tag, draft: false }));
    const { gh, writes } = github([...old, 'cli-v0.0.1', 'contract-v0.0.1'], releases);
    publishRelease(publication(gh, built('0.0.30', ['web'])));
    expect(writes.slice(2)).toEqual(['delete web-v0.0.1']);
  });

  it('[repo-019] publishes no part when a secret is missing', () => {
    const { gh, writes } = github();
    const folder = built('0.0.7', ['server-app', 'web']);
    const publicKey = path.join(folder, 'update-key.pub');
    writeFileSync(publicKey, 'public');
    expect(() => publishRelease(publication(gh, folder, { publicKey }))).toThrow(
      'PUBLISH_MINISIGN_KEY',
    );
    expect(writes).toEqual([]);
  });

  it('[repo-019] attaches the signature to the release when the key is there', () => {
    const { bin } = fakeMinisign();
    folders.push(bin);
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    const calls: string[] = [];
    const { gh } = github();
    const folder = built('0.0.7', ['web']);
    const publicKey = path.join(folder, 'update-key.pub');
    writeFileSync(publicKey, 'public');
    publishRelease(
      publication((args) => (calls.push(args.join(' ')), gh(args)), folder, {
        publicKey,
        secrets: { key: 'key', password: 'password' },
      }),
    );
    expect(calls.find((call) => call.startsWith('release create'))).toContain('SHA256SUMS.minisig');
  });

  it.each([
    ['was changed after the build', 'web/app.zip', /does not match SHA256SUMS/],
    ['names another commit', 'web/release.json', /was not built as web/],
  ])('[repo-020] refuses a file that %s', (_, file, reason) => {
    const { gh, writes } = github();
    const folder = built('0.0.7', ['web']);
    writeFileSync(path.join(folder, file), '{"part":"web","version":"0.0.7","commit":"other"}');
    expect(() => publishRelease(publication(gh, folder))).toThrow(reason);
    expect(writes).toEqual([]);
  });
});
