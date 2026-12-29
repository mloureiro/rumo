import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { SHARED_ROOT_FILES } from './affected.ts';
import { git, partReleaseVersion } from './release-version.ts';

export type PublishedPart = 'server-app' | 'web';

export type Versions = Record<PublishedPart, string>;

export interface PublishPlan {
  readonly publish: Record<PublishedPart, boolean>;
  readonly versions: Versions;
  readonly prune: readonly string[];
}

export interface Trigger {
  readonly event: string;
  readonly publishReleases: string;
}

export const PUBLISHED_PARTS: readonly PublishedPart[] = ['server-app', 'web'];

const INPUTS: Record<PublishedPart, readonly string[]> = {
  'server-app': ['apps/server-app/', 'apps/api/', 'apps/cli/', 'packages/'],
  web: ['apps/web/', 'assets/tokens/', 'packages/'],
};
const NOT_SHIPPED = /(?:^|\/)(?:test|tests|phone|docs)\/|\.md$/;
export const KEPT_RELEASES = 20;

const RELEASE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

function numbers(version: string): number[] {
  const match = RELEASE_VERSION.exec(version);
  if (match === null) throw new Error(`"${version}" is not a version like 1.0.0`);
  return match.slice(1).map(Number);
}

function compare(left: string, right: string): number {
  const other = numbers(right);
  const own = numbers(left);
  const at = own.findIndex((number, index) => number !== other[index]);
  return at < 0 ? 0 : own[at]! - other[at]!;
}

function releaseVersions(part: PublishedPart, tags: readonly string[]): string[] {
  const prefix = `${part}-v`;
  return tags
    .filter((tag) => tag.startsWith(prefix))
    .map((tag) => tag.slice(prefix.length))
    .filter((version) => RELEASE_VERSION.test(version))
    .sort((a, b) => compare(b, a));
}

export function isSuperseded(
  part: PublishedPart,
  version: string,
  tags: readonly string[],
): boolean {
  const [newest] = releaseVersions(part, tags);
  return newest !== undefined && compare(newest, version) >= 0;
}

export function prunable(tags: readonly string[]): string[] {
  return PUBLISHED_PARTS.flatMap((part) =>
    releaseVersions(part, tags)
      .slice(KEPT_RELEASES)
      .map((version) => `${part}-v${version}`),
  );
}

const isInput = (part: PublishedPart, file: string): boolean =>
  SHARED_ROOT_FILES.has(file) ||
  (INPUTS[part].some((directory) => file.startsWith(directory)) && !NOT_SHIPPED.test(file));

export function planPublish(
  tags: readonly string[],
  changedSince: (tag: string) => readonly string[],
  versions: Versions,
): PublishPlan {
  const publishes = (part: PublishedPart): boolean => {
    const [last] = releaseVersions(part, tags);
    if (last === undefined) return true;
    if (isSuperseded(part, versions[part], tags)) return false;
    return changedSince(`${part}-v${last}`).some((file) => isInput(part, file));
  };
  return {
    publish: { 'server-app': publishes('server-app'), web: publishes('web') },
    versions,
    prune: prunable(tags),
  };
}

export function repositoryPlan(root: string): PublishPlan {
  const lines = (args: readonly string[]): string[] => git(root, args).split('\n').filter(Boolean);
  return planPublish(
    lines(['tag', '--list']),
    (tag) => lines(['diff', '--name-only', '--no-renames', tag, 'HEAD']),
    {
      'server-app': partReleaseVersion(root, 'server-app'),
      web: partReleaseVersion(root, 'web'),
    },
  );
}

export function jobOutputs(plan: PublishPlan, trigger: Trigger): Record<string, string> {
  const builds = (part: PublishedPart): boolean => {
    if (trigger.event === 'workflow_dispatch') return true;
    return (
      trigger.event === 'workflow_run' && trigger.publishReleases === 'true' && plan.publish[part]
    );
  };
  return {
    server_app: String(builds('server-app')),
    web: String(builds('web')),
    server_app_version: plan.versions['server-app'],
    web_version: plan.versions.web,
  };
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const plan = repositoryPlan(root);
  const outputs = jobOutputs(plan, {
    event: process.env.EVENT ?? '',
    publishReleases: process.env.PUBLISH_RELEASES ?? '',
  });
  console.log(JSON.stringify({ ...plan, outputs }));
  if (process.env.GITHUB_OUTPUT !== undefined)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      Object.entries(outputs)
        .map(([name, value]) => `${name}=${value}\n`)
        .join(''),
    );
}
