import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';

import { Command, InvalidArgumentError } from 'commander';

import { CliError, UsageError } from '../../errors.js';
import { assetUrl, downloadAsset, verifiedChecksums } from '../../update/download.js';
import { fetchReleases, parseSemver, type Release } from '../../update/release-source.js';
import { MAX_PUBLIC_KEY_BYTES, parsePublicKey } from '../../update/signature.js';
import type { Context } from '../context.js';

const MANIFEST = 'release.json';
const MAX_MANIFEST_BYTES = 16 * 1024;
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;

const PARTS = {
  'server-app': { prefix: 'server-app-v', archive: 'rumo-server-app.zip' },
  web: { prefix: 'web-v', archive: 'rumo-web.zip' },
} as const;

type Part = keyof typeof PARTS;

function partOf(text: string): Part {
  if (!Object.hasOwn(PARTS, text)) {
    throw new InvalidArgumentError(`--part is one of ${Object.keys(PARTS).join(', ')}`);
  }
  return text as Part;
}

function versionOf(text: string): string {
  if (parseSemver(text) === null) throw new InvalidArgumentError('--version takes x.y.z');
  return text;
}

const releasesOf = (ctx: Context, part: Part): Promise<Release[]> =>
  fetchReleases(ctx.rt.fetch, ctx.rt.env, PARTS[part].prefix, ctx.rt.interrupt);

export async function runReleaseList(ctx: Context, part: Part): Promise<void> {
  const releases = await releasesOf(ctx, part);
  ctx.out(JSON.stringify({ releases: releases.map(({ version, tag }) => ({ version, tag })) }));
}

function readPublicKey(file: string): string {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CliError(`the public key ${file} cannot be read (${reason})`);
  }
  if (Buffer.byteLength(text) > MAX_PUBLIC_KEY_BYTES) {
    throw new CliError('the update public key is too large');
  }
  parsePublicKey(text);
  return text;
}

function checkManifest(file: string, part: Part, version: string): void {
  let manifest: { part?: unknown; version?: unknown } | null;
  try {
    manifest = JSON.parse(readFileSync(file, 'utf8')) as typeof manifest;
  } catch {
    throw new CliError(`${MANIFEST} is not JSON`);
  }
  if (manifest?.part !== part || manifest.version !== version) {
    throw new CliError(
      `${MANIFEST} is for ${String(manifest?.part)} ${String(manifest?.version)}, not for ${part} ${version}`,
    );
  }
}

export interface FetchOptions {
  readonly part: Part;
  readonly version: string;
  readonly into: string;
  readonly publicKey?: string;
}

export async function runReleaseFetch(ctx: Context, options: FetchOptions): Promise<void> {
  const { part, version } = options;
  const into = path.resolve(ctx.rt.cwd(), options.into);
  const updateKey = options.publicKey === undefined ? null : readPublicKey(options.publicKey);
  const release = (await releasesOf(ctx, part)).find((entry) => entry.version === version);
  if (release === undefined) throw new CliError(`there is no ${part} release ${version}`);

  const wanted = [
    { name: MANIFEST, maxBytes: MAX_MANIFEST_BYTES },
    { name: PARTS[part].archive, maxBytes: MAX_ARCHIVE_BYTES },
  ].map((entry) => ({ ...entry, url: assetUrl(release, entry.name) }));
  const { sumOf, signedBy } = await verifiedChecksums(ctx.rt, release, updateKey, ctx.rt.interrupt);
  const sums = wanted.map((entry) => ({ ...entry, sha256: sumOf(entry.name) }));

  const created = !existsSync(into);
  mkdirSync(into, { recursive: true, mode: 0o700 });
  const files = sums.map((entry) => path.join(into, entry.name));
  try {
    for (const [at, entry] of sums.entries()) {
      const file = files[at]!;
      rmSync(file, { force: true });
      await downloadAsset(ctx.rt, {
        ...entry,
        file: `${file}.part`,
        mode: 0o600,
        interrupt: ctx.rt.interrupt,
      });
      renameSync(`${file}.part`, file);
      if (entry.name === MANIFEST) checkManifest(file, part, version);
    }
  } catch (error) {
    for (const file of files) {
      rmSync(file, { force: true });
      rmSync(`${file}.part`, { force: true });
    }
    if (created) rmdirSync(into);
    throw error;
  }
  const [manifest, archive] = files;
  ctx.out(JSON.stringify({ part, version, tag: release.tag, archive, manifest, signedBy }));
}

export function registerRelease(
  internal: Command,
  withContext: (command: Command) => Context,
  refuseInRun: (ctx: Context, name: string) => void,
): void {
  const release = internal
    .command('release')
    .description('Find and download the releases of the server app and the browser client')
    .action(() => {
      throw new UsageError('rumo internal release needs a subcommand: list, fetch');
    });

  const context = (command: Command): Context => {
    const ctx = withContext(command);
    refuseInRun(ctx, 'release');
    return ctx;
  };

  release
    .command('list')
    .requiredOption('--part <part>', 'server-app or web', partOf)
    .description('Print the published releases of a part as JSON, newest first')
    .action(async (options: { part: Part }, command: Command) => {
      await runReleaseList(context(command), options.part);
    });

  release
    .command('fetch')
    .requiredOption('--part <part>', 'server-app or web', partOf)
    .requiredOption('--version <version>', 'the version to download, x.y.z', versionOf)
    .requiredOption('--into <folder>', 'where the files go')
    .option('--public-key <file>', 'refuse a release this minisign key did not sign')
    .description('Download one release and check its checksums and signature')
    .action(async (options: FetchOptions, command: Command) => {
      await runReleaseFetch(context(command), options);
    });
}
