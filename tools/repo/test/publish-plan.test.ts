import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { planPublish, repositoryPlan } from '../src/publish-plan.js';
import { commit, emptyRepository, run } from './git-fixture.js';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const PUBLISHED = ['server-app-v0.0.5', 'web-v0.0.5'];

describe('the publish plan', () => {
  it.each([
    ['only the web', ['apps/web/src/app.tsx'], false, true],
    ['only the API', ['apps/api/src/main.ts'], true, false],
    ['the CLI', ['apps/cli/src/main.ts'], true, false],
    ['both', ['apps/web/src/app.tsx', 'apps/server-app/src-tauri/core/src/spec.rs'], true, true],
    ['a package', ['packages/contract/src/version.ts'], true, true],
    ['the lockfile', ['pnpm-lock.yaml'], true, true],
    ['a root build file', ['tsconfig.base.json'], true, true],
    ['the design tokens', ['assets/tokens/tokens.json'], false, true],
    [
      'only tests, docs and changelogs',
      [
        'apps/api/test/web.test.ts',
        'apps/server-app/src-tauri/core/tests/menu.rs',
        'apps/web/phone/list.spec.ts',
        'apps/web/docs/page.png',
        'apps/cli/CHANGELOG.md',
        'packages/sealing/test/vectors/signatures.json',
        'docs/manual/container.md',
        'requirements/catalogue/api.md',
      ],
      false,
      false,
    ],
    ['another part', ['apps/mobile/src/main.ts', 'e2e/browser/parity.spec.ts'], false, false],
  ])('[repo-015] after a change of %s', (_, files, serverApp, web) => {
    expect(planPublish(PUBLISHED, () => files).publish).toEqual({ 'server-app': serverApp, web });
  });

  it('[repo-015] publishes a part that has no tag yet', () => {
    expect(planPublish(['web-v0.0.5', 'cli-v1.0.0'], () => []).publish).toEqual({
      'server-app': true,
      web: false,
    });
  });

  it('[repo-015] compares with the newest tag by number', () => {
    const asked: string[] = [];
    planPublish(['web-v0.0.9', 'web-v0.0.10', 'server-app-v0.1.2', 'server-app-v0.0.30'], (tag) => {
      asked.push(tag);
      return [];
    });
    expect(asked.sort()).toEqual(['server-app-v0.1.2', 'web-v0.0.10']);
  });

  it('[repo-015] counts what changed in every merge since the last tag', () => {
    const root = emptyRepository();
    folders.push(root);
    commit(root, 'README.md');
    run(root, 'tag', 'server-app-v0.0.1');
    run(root, 'tag', 'web-v0.0.1');
    commit(root, 'apps/api/src/main.ts');
    commit(root, 'docs/one.md');
    commit(root, 'docs/two.md');
    expect(repositoryPlan(root).publish).toEqual({ 'server-app': true, web: false });
  });

  it('[repo-015] prunes all but the newest 20 releases of each published part and nothing else', () => {
    const numbers = Array.from({ length: 22 }, (_, index) => index + 1);
    const tags = [
      ...numbers.map((n) => `server-app-v0.0.${n}`),
      ...numbers.slice(0, 21).map((n) => `web-v0.0.${n}`),
      ...numbers.map((n) => `cli-v0.0.${n}`),
      ...numbers.map((n) => `contract-v0.0.${n}`),
    ];
    expect(planPublish(tags, () => []).prune).toEqual([
      'server-app-v0.0.2',
      'server-app-v0.0.1',
      'web-v0.0.1',
    ]);
  });
});
