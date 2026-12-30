import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '../src/commands/program.js';
import { testRuntime, type TestRuntime } from './support/runtime.js';
import { startServer, type FakeServer } from './support/server.js';

const ARCHIVE = 'rumo-server-app.zip';
const KEY_ID = Buffer.from('0102030405060708', 'hex');

const runtimes: TestRuntime[] = [];
const servers: FakeServer[] = [];

afterEach(async () => {
  for (const test of runtimes.splice(0)) test.dispose();
  for (const server of servers.splice(0)) await server.stop();
});

const sha256 = (content: string): string => createHash('sha256').update(content).digest('hex');

function minisignKey(): { pub: string; signatureOf: (message: string, tag: string) => string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const line = (bytes: Buffer): string =>
    Buffer.concat([Buffer.from('Ed'), KEY_ID, bytes]).toString('base64');
  return {
    pub: `untrusted comment: test\n${line(raw)}\n`,
    signatureOf: (message, tag) => {
      const signature = sign(null, Buffer.from(message), privateKey);
      const global = sign(null, Buffer.concat([signature, Buffer.from(tag)]), privateKey);
      return `untrusted comment: test\n${line(signature)}\ntrusted comment: ${tag}\n${global.toString('base64')}\n`;
    },
  };
}

interface Entry {
  readonly tag: string;
  readonly draft?: boolean;
  readonly prerelease?: boolean;
  readonly files?: Readonly<Record<string, string>>;
  readonly cut?: string;
  readonly stall?: string;
}

const files = (version: string, part = 'server-app'): Record<string, string> => {
  const archive = `archive of ${version}`;
  const manifest = JSON.stringify({ part, version });
  return {
    [ARCHIVE]: archive,
    'release.json': manifest,
    SHA256SUMS: `${sha256(archive)}  ${ARCHIVE}\n${sha256(manifest)}  release.json\n`,
  };
};

async function source(entries: readonly Entry[]): Promise<string> {
  let base = '';
  const server = await startServer((request) => {
    if (request.path.startsWith('/releases')) {
      return {
        body: entries.map((entry) => ({
          tag_name: entry.tag,
          draft: entry.draft === true,
          prerelease: entry.prerelease === true,
          assets: Object.keys(entry.files ?? {}).map((name) => ({
            name,
            browser_download_url: `${base}/assets/${entry.tag}/${name}`,
          })),
        })),
      };
    }
    const [, , tag, name = ''] = request.path.split('/');
    const entry = entries.find((one) => one.tag === tag);
    const content = entry?.files?.[name];
    if (entry === undefined || content === undefined) return undefined;
    return {
      stream: (response) => {
        if (entry.cut === name) {
          response.write(content.slice(0, 4), () => response.destroy());
        } else if (entry.stall === name) {
          response.write(content.slice(0, 4));
        } else {
          response.end(content);
        }
      },
    };
  });
  servers.push(server);
  base = server.url;
  return `${server.url}/releases`;
}

function cli(listUrl: string, interrupt?: AbortSignal): TestRuntime {
  const test = testRuntime({
    env: { RUMO_RELEASES_URL: listUrl },
    ...(interrupt === undefined ? {} : { interrupt }),
  });
  runtimes.push(test);
  return test;
}

const fetchArgs = (test: TestRuntime, version: string, extra: string[] = []): string[] => [
  'internal',
  'release',
  'fetch',
  '--part',
  'server-app',
  '--version',
  version,
  '--into',
  test.path('download'),
  ...extra,
];

function withKey(test: TestRuntime, pub: string): string[] {
  writeFileSync(test.path('update-key.pub'), pub);
  return ['--public-key', test.path('update-key.pub')];
}

describe('rumo internal release list', () => {
  it.each([
    ['server-app', ['server-app-v0.0.10', 'server-app-v0.0.9']],
    ['web', ['web-v0.0.12']],
  ])(
    '[cli-127] prints the published %s releases as JSON, newest first, without drafts, prereleases, other parts or versions that are not x.y.z',
    async (part, tags) => {
      const listUrl = await source([
        { tag: 'server-app-v0.0.9' },
        { tag: 'server-app-v0.0.10' },
        { tag: 'server-app-v0.0.11', draft: true },
        { tag: 'server-app-v0.0.12', prerelease: true },
        { tag: 'server-app-v1.0' },
        { tag: 'server-app-v1.0.0-rc.1' },
        { tag: 'web-v0.0.12' },
        { tag: 'cli-v9.0.0' },
      ]);
      const test = cli(listUrl);
      expect(await runCli(['internal', 'release', 'list', '--part', part], test.rt)).toBe(0);
      expect(JSON.parse(test.captured.stdout)).toEqual({
        releases: tags.map((tag) => ({ tag, version: tag.slice(tag.lastIndexOf('v') + 1) })),
      });
    },
  );
});

describe('rumo internal release list --server-contract', () => {
  const web = (version: string, manifest: Record<string, unknown> | string = {}): Entry => ({
    tag: `web-v${version}`,
    files: {
      'release.json':
        typeof manifest === 'string'
          ? manifest
          : JSON.stringify({
              part: 'web',
              version,
              contract: 1,
              contractVersion: '1.4.0',
              ...manifest,
            }),
    },
  });

  const listed = async (entries: readonly Entry[], extra: string[] = []) => {
    const test = cli(await source(entries));
    const args = ['internal', 'release', 'list', '--part', 'web', '--server-contract', '1.4.0'];
    expect(await runCli([...args, ...extra], test.rt), test.captured.stderr).toBe(0);
    const { releases } = JSON.parse(test.captured.stdout) as {
      releases: { version: string; compatible?: boolean }[];
    };
    return Object.fromEntries(releases.map((one) => [one.version, one.compatible ?? 'not read']));
  };

  it.each<[string, Entry, boolean]>([
    ['the same contract version', web('0.0.9'), true],
    ['an older contract version', web('0.0.9', { contractVersion: '1.3.9' }), true],
    ['a newer contract version', web('0.0.9', { contractVersion: '1.10.0' }), false],
    ['another contract number', web('0.0.9', { contract: 2 }), false],
    ['no contract version', web('0.0.9', { contractVersion: undefined }), false],
    ['a manifest of another part', web('0.0.9', { part: 'server-app' }), false],
    ['a manifest of another version', web('0.0.9', { version: '0.0.8' }), false],
    ['a manifest that is not JSON', web('0.0.9', '{'), false],
    ['no manifest', { tag: 'web-v0.0.9' }, false],
  ])('[cli-139] marks a browser client release with %s', async (_, entry, compatible) => {
    expect(await listed([entry])).toEqual({ '0.0.9': compatible });
  });

  it('[cli-139] reads from the newest down to the first it can serve, and none that is not newer', async () => {
    const newer = web('0.0.9', { contractVersion: '1.5.0' });
    const releases = [web('0.0.7'), web('0.0.8'), newer];
    expect(await listed(releases)).toEqual({ '0.0.9': false, '0.0.8': true, '0.0.7': 'not read' });
    expect(await listed(releases, ['--newer-than', '0.0.8'])).toEqual({
      '0.0.9': false,
      '0.0.8': 'not read',
      '0.0.7': 'not read',
    });
  });

  it('[cli-139] reads no more than five releases', async () => {
    const releases = ['1', '2', '3', '4', '5', '6'].map((patch) =>
      web(`0.0.${patch}`, { contract: 2 }),
    );
    expect(await listed(releases)).toMatchObject({ '0.0.2': false, '0.0.1': 'not read' });
  });
});

describe('rumo internal release fetch', () => {
  it('[cli-128] downloads the archive and release.json of the asked version after their checksums match', async () => {
    const test = cli(
      await source([
        { tag: 'server-app-v0.0.3', files: files('0.0.3') },
        { tag: 'server-app-v0.0.2', files: files('0.0.2') },
      ]),
    );
    expect(await runCli(fetchArgs(test, '0.0.2'), test.rt)).toBe(0);
    expect(JSON.parse(test.captured.stdout)).toEqual({
      part: 'server-app',
      version: '0.0.2',
      tag: 'server-app-v0.0.2',
      archive: test.path('download', ARCHIVE),
      manifest: test.path('download', 'release.json'),
      signedBy: null,
    });
    expect(readFileSync(test.path('download', ARCHIVE), 'utf8')).toBe('archive of 0.0.2');
  });

  const good = files('0.0.2');
  const without = (name: string): Record<string, string> =>
    Object.fromEntries(Object.entries(good).filter(([key]) => key !== name));

  it.each<[string, Partial<Entry>, RegExp]>([
    [
      'a wrong sum',
      { files: { ...good, [ARCHIVE]: 'something else' } },
      /checksum of rumo-server-app.zip does not match/,
    ],
    ['no archive', { files: without(ARCHIVE) }, /has no rumo-server-app.zip asset/],
    ['no release.json', { files: without('release.json') }, /has no release.json asset/],
    ['no SHA256SUMS', { files: without('SHA256SUMS') }, /has no SHA256SUMS/],
    ['a download cut halfway', { files: good, cut: ARCHIVE }, /broke off/],
    [
      'a release.json of another version',
      { files: files('0.0.1') },
      /release.json is for server-app 0.0.1, not for server-app 0.0.2/,
    ],
    [
      'a release.json of another part',
      { files: files('0.0.2', 'web') },
      /release.json is for web 0.0.2/,
    ],
  ])('[cli-129] refuses a release with %s and leaves nothing behind', async (_, entry, error) => {
    const test = cli(await source([{ tag: 'server-app-v0.0.2', ...entry }]));
    expect(await runCli(fetchArgs(test, '0.0.2'), test.rt)).toBe(1);
    expect(test.captured.stderr).toMatch(error);
    expect(existsSync(test.path('download'))).toBe(false);
  });

  it('[cli-129] stops a download that is interrupted and leaves nothing behind', async () => {
    const interrupt = new AbortController();
    const test = cli(
      await source([{ tag: 'server-app-v0.0.2', files: good, stall: ARCHIVE }]),
      interrupt.signal,
    );
    const running = runCli(fetchArgs(test, '0.0.2'), test.rt);
    const part = path.join(test.path('download'), `${ARCHIVE}.part`);
    while (!existsSync(part)) await new Promise((resolve) => setTimeout(resolve, 10));
    interrupt.abort();
    expect(await running).toBe(1);
    expect(existsSync(test.path('download'))).toBe(false);
  });

  it('[cli-130] with --public-key, takes a release the key signed for its own tag', async () => {
    const key = minisignKey();
    const signature = key.signatureOf(good['SHA256SUMS']!, 'server-app-v0.0.2');
    const test = cli(
      await source([
        { tag: 'server-app-v0.0.2', files: { ...good, 'SHA256SUMS.minisig': signature } },
      ]),
    );
    expect(await runCli(fetchArgs(test, '0.0.2', withKey(test, key.pub)), test.rt)).toBe(0);
    expect(JSON.parse(test.captured.stdout)).toMatchObject({ signedBy: '0807060504030201' });
  });

  it.each([
    ['no signature', undefined, /has no SHA256SUMS.minisig/],
    ['a signature made for another tag', 'server-app-v0.0.1', /made for server-app-v0.0.1/],
  ])(
    '[cli-130] with --public-key, refuses a release with %s and leaves nothing behind',
    async (_, signedFor, error) => {
      const key = minisignKey();
      const signed: Record<string, string> =
        signedFor === undefined
          ? good
          : { ...good, 'SHA256SUMS.minisig': key.signatureOf(good['SHA256SUMS']!, signedFor) };
      const test = cli(await source([{ tag: 'server-app-v0.0.2', files: signed }]));
      expect(await runCli(fetchArgs(test, '0.0.2', withKey(test, key.pub)), test.rt)).toBe(1);
      expect(test.captured.stderr).toMatch(error);
      expect(existsSync(test.path('download'))).toBe(false);
    },
  );
});
