import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { jobOutputs, planPublish, repositoryPlan } from '../src/publish-plan.js';
import { commit, emptyRepository, run, write } from './git-fixture.js';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const PUBLISHED = ['server-app-v0.0.5', 'web-v0.0.5'];
const NEXT = { 'server-app': '0.0.99', web: '0.0.99' };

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
    expect(planPublish(PUBLISHED, () => files, NEXT).publish).toEqual({
      'server-app': serverApp,
      web,
    });
  });

  it('[repo-015] publishes a part that has no tag yet', () => {
    expect(planPublish(['web-v0.0.5', 'cli-v1.0.0'], () => [], NEXT).publish).toEqual({
      'server-app': true,
      web: false,
    });
  });

  it('[repo-015] compares with the newest tag by number', () => {
    const asked: string[] = [];
    planPublish(
      ['web-v0.0.9', 'web-v0.0.10', 'server-app-v0.1.2', 'server-app-v0.0.30'],
      (tag) => {
        asked.push(tag);
        return [];
      },
      { 'server-app': '0.1.99', web: '0.0.99' },
    );
    expect(asked.sort()).toEqual(['server-app-v0.1.2', 'web-v0.0.10']);
  });

  it('[repo-015] counts what changed in every merge since the last tag', () => {
    const root = emptyRepository();
    folders.push(root);
    write(root, 'apps/web/package.json', '{"version":"0.0.0"}');
    write(root, 'apps/server-app/package.json', '{"version":"0.0.0"}');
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
    expect(planPublish(tags, () => [], NEXT).prune).toEqual([
      'server-app-v0.0.2',
      'server-app-v0.0.1',
      'web-v0.0.1',
    ]);
  });

  it.each([
    ['the commit of the newest release', '0.0.5'],
    ['an older commit whose run finishes late', '0.0.4'],
  ])('[repo-020] publishes nothing for %s', (_, version) => {
    const plan = planPublish(PUBLISHED, () => ['pnpm-lock.yaml'], {
      'server-app': version,
      web: version,
    });
    expect(plan.publish).toEqual({ 'server-app': false, web: false });
  });
});

describe('what the publish workflow builds', () => {
  const plan = planPublish(PUBLISHED, () => ['apps/web/src/app.tsx'], NEXT);

  it.each([
    ['a push to main, publishing on', 'workflow_run', 'true', 'false', 'true'],
    ['a push to main, the variable missing', 'workflow_run', '', 'false', 'false'],
    ['a push to main, the variable not exactly true', 'workflow_run', 'TRUE', 'false', 'false'],
    ['a dry run, the variable missing', 'workflow_dispatch', '', 'true', 'true'],
    ['any other event', 'push', 'true', 'false', 'false'],
  ])('[repo-017] for %s', (_, event, publishReleases, serverApp, web) => {
    expect(jobOutputs(plan, { event, publishReleases })).toMatchObject({
      server_app: serverApp,
      web,
      web_version: '0.0.99',
    });
  });
});
