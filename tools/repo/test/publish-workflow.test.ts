import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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
});
