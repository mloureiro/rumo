import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { commit, emptyRepository, run } from './git-fixture.js';

const workflow = readFileSync(
  fileURLToPath(new URL('../../../.github/workflows/publish.yml', import.meta.url)),
  'utf8',
);

const jobs = new Map(
  workflow
    .slice(workflow.indexOf('\njobs:\n'))
    .split(/\n {2}(?=[\w-]+:\n)/)
    .slice(1)
    .map((block) => [block.slice(0, block.indexOf(':')), block]),
);
const publish = jobs.get('publish') ?? '';
const guard = /^\s*run: (git merge-base .*)$/m.exec(workflow)?.[1] ?? '';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function checkout(): { root: string; merged: string; unmerged: string; tip: string } {
  const root = emptyRepository();
  folders.push(root);
  commit(root, 'one');
  const merged = run(root, 'rev-parse', 'HEAD');
  commit(root, 'two');
  const tip = run(root, 'rev-parse', 'HEAD');
  run(root, 'update-ref', 'refs/remotes/origin/main', tip);
  run(root, 'checkout', '-q', '-b', 'elsewhere', merged);
  commit(root, 'three');
  const unmerged = run(root, 'rev-parse', 'HEAD');
  run(root, 'checkout', '-q', 'main');
  return { root, merged, unmerged, tip };
}

const detach = (root: string, sha: string): void => {
  execFileSync('bash', ['-eo', 'pipefail', '-c', guard], {
    cwd: root,
    env: { ...process.env, COMMIT: sha },
    stdio: 'pipe',
  });
};

describe('the publish workflow', () => {
  it.each([
    "github.event_name == 'workflow_run'",
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.head_branch == 'main'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
    "vars.PUBLISH_RELEASES == 'true'",
  ])('[repo-017] publishes only when %s', (condition) => {
    const guard = publish.slice(publish.indexOf('if: >-'), publish.indexOf('runs-on:'));
    expect(guard).toContain(`&& ${condition}`);
    expect(guard).not.toContain('||' + ' github.event_name');
  });

  it('[repo-017] gives write access to the publishing job alone, which builds nothing', () => {
    expect(
      [...jobs].filter(([, block]) => block.includes(': write')).map(([name]) => name),
    ).toEqual(['publish']);
    expect(publish).not.toMatch(/pnpm|cargo|bun /);
  });

  it('[repo-017] puts no event field into a script and pins every action to a commit', () => {
    const scripts = [...workflow.matchAll(/^\s*(?:- )?run: (.*)$/gm)].map((match) => match[1]);
    expect(scripts.filter((script) => /\$\{\{|^[|>]/.test(script ?? ''))).toEqual([]);
    const actions = [...workflow.matchAll(/uses: (\S+)/g)].map((match) => match[1]);
    expect(actions.filter((action) => !/@[0-9a-f]{40}$/.test(action ?? ''))).toEqual([]);
  });

  it('[repo-017] checks out no commit an event names, only main, in every job', () => {
    expect(workflow).not.toMatch(/^\s*ref:/m);
    for (const [, block] of jobs) {
      const steps = block.split(/\n {6}(?:# .*\n {6})?- /);
      const at = steps.findIndex((step) => step.startsWith('uses: actions/checkout@'));
      expect(steps[at]).toContain('fetch-depth: 0');
      expect(steps[at + 1]).toContain('COMMIT: ${{ github.event.workflow_run.head_sha }}');
      expect(steps[at + 1]).toContain(`run: ${guard}`);
    }
  });

  it('[repo-017] moves to a commit that was merged into main', () => {
    const { root, merged } = checkout();
    detach(root, merged);
    expect(run(root, 'rev-parse', 'HEAD')).toBe(merged);
  });

  it.each(['a commit main does not have', 'no commit at all'])('[repo-017] refuses %s', (kind) => {
    const { root, unmerged, tip } = checkout();
    expect(() => detach(root, kind === 'no commit at all' ? '' : unmerged)).toThrow();
    expect(run(root, 'rev-parse', 'HEAD')).toBe(tip);
  });
});
