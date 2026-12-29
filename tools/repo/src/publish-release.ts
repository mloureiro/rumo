import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isSuperseded, prunable, PUBLISHED_PARTS, type PublishedPart } from './publish-plan.ts';
import {
  CHECKSUMS_FILE,
  MANIFEST_FILE,
  sha256Of,
  type ReleaseManifest,
} from './release-manifest.ts';
import { signChecksums, type SigningSecrets } from './release-sign.ts';

export type Gh = (args: readonly string[]) => string;

export interface Publication {
  readonly gh: Gh;
  readonly repository: string;
  readonly commit: string;
  readonly folder: string;
  readonly publicKey: string;
  readonly secrets: SigningSecrets;
  readonly log: (line: string) => void;
}

interface ListedRelease {
  readonly id: number;
  readonly tag_name: string;
  readonly draft: boolean;
}

interface Pending {
  readonly part: PublishedPart;
  readonly tag: string;
  readonly folder: string;
}

const lines = (text: string): string[] => text.split('\n').filter(Boolean);

function publishedTags({ gh, repository }: Publication): string[] {
  return PUBLISHED_PARTS.flatMap((part) =>
    lines(
      gh([
        'api',
        '--paginate',
        `repos/${repository}/git/matching-refs/tags/${part}-v`,
        '--jq',
        '.[].ref',
      ]),
    ).map((ref) => ref.replace(/^refs\/tags\//, '')),
  );
}

function listedReleases({ gh, repository }: Publication): ListedRelease[] {
  return lines(
    gh([
      'api',
      '--paginate',
      `repos/${repository}/releases?per_page=100`,
      '--jq',
      '.[] | {id, tag_name, draft}',
    ]),
  ).map((line) => JSON.parse(line) as ListedRelease);
}

function assertComplete(folder: string): void {
  const names = lines(readFileSync(path.join(folder, CHECKSUMS_FILE), 'utf8')).map((line) => {
    const [sum, name = ''] = line.split('  ');
    if (sha256Of(path.join(folder, name)) !== sum)
      throw new Error(`${path.join(folder, name)} does not match ${CHECKSUMS_FILE}`);
    return name;
  });
  if (!names.includes(MANIFEST_FILE))
    throw new Error(`${CHECKSUMS_FILE} in ${folder} does not cover ${MANIFEST_FILE}`);
}

function pendingRelease(
  publication: Publication,
  part: PublishedPart,
  tags: readonly string[],
): Pending[] {
  const folder = path.join(publication.folder, part);
  if (!existsSync(folder)) return [];
  const manifest = JSON.parse(
    readFileSync(path.join(folder, MANIFEST_FILE), 'utf8'),
  ) as ReleaseManifest;
  if (manifest.part !== part || manifest.commit !== publication.commit)
    throw new Error(`${folder} was not built as ${part} from ${publication.commit}`);
  assertComplete(folder);
  const tag = `${part}-v${manifest.version}`;
  if (isSuperseded(part, manifest.version, tags)) {
    publication.log(`${tag}: this version or a newer one is already published`);
    return [];
  }
  return [{ part, tag, folder }];
}

function create(publication: Publication, { part, tag, folder }: Pending): void {
  const { gh, repository, commit } = publication;
  const ofThisPart = new RegExp(`^${part}-v\\d+\\.\\d+\\.\\d+$`);
  for (const release of listedReleases(publication))
    if (release.draft && ofThisPart.test(release.tag_name))
      gh(['api', '-X', 'DELETE', `repos/${repository}/releases/${release.id}`]);
  const files = readdirSync(folder)
    .sort()
    .map((name) => path.join(folder, name));
  // Not "latest": these releases are read by their tag prefix, and the badge would move on every merge.
  gh([
    'release',
    'create',
    tag,
    ...files,
    '--draft',
    '--target',
    commit,
    '--title',
    tag,
    '--notes',
    `Built from ${commit}.`,
  ]);
  gh(['release', 'edit', tag, '--draft=false', '--latest=false']);
  publication.log(`${tag}: published`);
}

function prune(publication: Publication): void {
  const { gh, repository } = publication;
  const old = prunable(publishedTags(publication));
  if (old.length === 0) return;
  const released = new Set(
    listedReleases(publication)
      .filter((release) => !release.draft)
      .map((release) => release.tag_name),
  );
  for (const tag of old) {
    if (released.has(tag)) gh(['release', 'delete', tag, '--yes', '--cleanup-tag']);
    else gh(['api', '-X', 'DELETE', `repos/${repository}/git/refs/tags/${tag}`]);
    publication.log(`${tag}: deleted`);
  }
}

export function publishRelease(publication: Publication): void {
  const tags = publishedTags(publication);
  const pending = PUBLISHED_PARTS.flatMap((part) => pendingRelease(publication, part, tags));
  // Every part is signed before the first release exists, so a missing secret publishes nothing.
  for (const { tag, folder } of pending)
    signChecksums(publication.publicKey, folder, tag, publication.secrets);
  for (const release of pending) create(publication, release);
  prune(publication);
}

if (import.meta.main) {
  const folder = process.argv[2];
  const repository = process.env.GH_REPO;
  const commit = process.env.COMMIT;
  if (folder === undefined || !repository || !commit)
    throw new Error('usage: GH_REPO=<owner/name> COMMIT=<sha> publish-release <folder>');
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  publishRelease({
    gh: (args) =>
      execFileSync('gh', [...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
    repository,
    commit,
    folder: path.resolve(folder),
    publicKey: path.join(root, 'apps/server-app/update-key.pub'),
    secrets: {
      key: process.env.PUBLISH_MINISIGN_KEY ?? '',
      password: process.env.PUBLISH_MINISIGN_PASSWORD ?? '',
    },
    log: (line) => console.log(line),
  });
}
