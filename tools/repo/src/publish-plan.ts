import { fileURLToPath } from 'node:url';

import { SHARED_ROOT_FILES } from './affected.ts';
import { git } from './release-version.ts';

export type PublishedPart = 'server-app' | 'web';

export interface PublishPlan {
  readonly publish: Record<PublishedPart, boolean>;
  readonly prune: readonly string[];
}

const INPUTS: Record<PublishedPart, readonly string[]> = {
  'server-app': ['apps/server-app/', 'apps/api/', 'apps/cli/', 'packages/'],
  web: ['apps/web/', 'assets/tokens/', 'packages/'],
};
const NOT_SHIPPED = /(?:^|\/)(?:test|tests|phone|docs)\/|\.md$/;
export const KEPT_RELEASES = 20;

function releaseTags(part: PublishedPart, tags: readonly string[]): string[] {
  const pattern = new RegExp(`^${part}-v(\\d+)\\.(\\d+)\\.(\\d+)$`);
  return tags
    .flatMap((tag) => {
      const match = pattern.exec(tag);
      return match === null ? [] : [{ tag, version: match.slice(1).map(Number) }];
    })
    .sort((a, b) => {
      const at = a.version.findIndex((number, index) => number !== b.version[index]);
      return at < 0 ? 0 : b.version[at]! - a.version[at]!;
    })
    .map(({ tag }) => tag);
}

const isInput = (part: PublishedPart, file: string): boolean =>
  SHARED_ROOT_FILES.has(file) ||
  (INPUTS[part].some((directory) => file.startsWith(directory)) && !NOT_SHIPPED.test(file));

export function planPublish(
  tags: readonly string[],
  changedSince: (tag: string) => readonly string[],
): PublishPlan {
  const publishes = (part: PublishedPart): boolean => {
    const [last] = releaseTags(part, tags);
    return last === undefined || changedSince(last).some((file) => isInput(part, file));
  };
  const prune = (part: PublishedPart): string[] => releaseTags(part, tags).slice(KEPT_RELEASES);
  return {
    publish: { 'server-app': publishes('server-app'), web: publishes('web') },
    prune: [...prune('server-app'), ...prune('web')],
  };
}

export function repositoryPlan(root: string): PublishPlan {
  const lines = (args: readonly string[]): string[] => git(root, args).split('\n').filter(Boolean);
  return planPublish(lines(['tag', '--list']), (tag) =>
    lines(['diff', '--name-only', '--no-renames', tag, 'HEAD']),
  );
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  console.log(JSON.stringify(repositoryPlan(root)));
}
