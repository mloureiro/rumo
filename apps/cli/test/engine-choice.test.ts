import { FEATURES, type CatalogEngine } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { buildContext } from '../src/commands/context.js';
import {
  endpointProfilesFile,
  saveEndpointProfile,
  type EndpointProfile,
} from '../src/worker/engines/claude/profiles.js';
import type { ApiStub } from './support/api-stub.js';
import { useRig } from './support/harness.js';

const reported = vi.hoisted(() => ({ extra: [] as CatalogEngine[] }));

vi.mock('../src/worker/engines/registry.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/worker/engines/registry.js')>();
  return {
    ...actual,
    localEngines: (
      host: Parameters<typeof actual.localEngines>[0],
      warn?: Parameters<typeof actual.localEngines>[1],
    ) => [
      ...actual
        .localEngines(host, warn)
        .filter((entry) => !reported.extra.some((extra) => extra.id === entry.id)),
      ...reported.extra,
    ],
  };
});

const rig = useRig();
const PROCESS = { RUMO_WORKER_SPAWN: 'process' } as const;
const WITHOUT_ENGINES = FEATURES.filter((feature) => feature !== 'engines');
const CODEX: CatalogEngine = { id: 'codex', version: '0.9.0', supported: true };

function claimed(stub: ApiStub): string[] {
  return stub.bodies('claim-task').map((body) => String(body.id));
}

describe('what a tick asks for and claims by engine', () => {
  it('[cli-159] sends neither withEngine nor engines to a server without engines, and claims every task as Claude Code', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({ env: PROCESS, board: { features: WITHOUT_ENGINES } });
    await stub.addTask({ id: 'codexAAA', status: 'todo', engine: 'codex' });
    await stub.addTask({ id: 'nullAAAA', status: 'todo' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('list-tasks')[0]).not.toHaveProperty('withEngine');
    expect(stub.bodies('claim-task')).toHaveLength(2);
    for (const body of stub.bodies('claim-task')) expect(body).not.toHaveProperty('engines');
  });

  it('[cli-160] with engines announced, skips a task of an engine this machine lacks and claims the others with the claim list', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({ env: PROCESS });
    await stub.addTask({ id: 'codexAAA', status: 'todo', engine: 'codex' });
    await stub.addTask({ id: 'nullAAAA', status: 'todo' });
    await stub.addTask({ id: 'claudeAA', status: 'todo', engine: 'claude' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('list-tasks')[0]?.withEngine).toBe(true);
    expect(claimed(stub).sort()).toEqual(['claudeAA', 'nullAAAA']);
    for (const body of stub.bodies('claim-task')) expect(body.engines).toEqual(['claude']);
    expect(stub.tasks.get('codexAAA')?.status).toBe('todo');
    expect(cli.stdout()).toContain('SKIP codexAAA runs on codex, which this machine does not have');
  });

  it('[cli-160] claims a skipped task on a later tick once the machine reports its engine, sending it in the claim list', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({ env: PROCESS });
    await stub.addTask({ id: 'codexAAA', status: 'todo', engine: 'codex' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain('SKIP codexAAA runs on codex, which this machine does not have');
    expect(stub.tasks.get('codexAAA')?.status).toBe('todo');
    expect(claimed(stub)).toEqual([]);
    reported.extra = [CODEX];
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(claimed(stub)).toEqual(['codexAAA']);
    expect(stub.bodies('claim-task')[0]?.engines).toEqual(['claude', 'codex']);
  });

  it('[cli-228] a task whose agent says Codex is left by a machine without Codex and claimed by one with it, with Codex in the claim list', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({
      env: PROCESS,
      config:
        'agents:\n  coder:\n    description: writes code\n    tools: [Bash]\n    engine: codex\n',
    });
    await stub.addTask({ id: 'codexAgt', status: 'todo', agent: 'coder' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(claimed(stub)).toEqual([]);
    expect(stub.tasks.get('codexAgt')?.status).toBe('todo');
    expect(cli.stdout()).toContain('SKIP codexAgt runs on codex, which this machine does not have');
    reported.extra = [CODEX];
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(claimed(stub)).toEqual(['codexAgt']);
    expect(stub.bodies('claim-task')[0]?.engines).toEqual(['claude', 'codex']);
  });

  it('[cli-228] a machine without Codex claims a Codex-agent task pinned to it so its start can fail, and leaves one pinned elsewhere', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({
      env: PROCESS,
      config:
        'agents:\n  coder:\n    description: writes code\n    tools: [Bash]\n    engine: codex\n',
    });
    await stub.addTask({ id: 'pinnedAg', status: 'todo', agent: 'coder' });
    await stub.addTask({ id: 'elseAgnt', status: 'todo', agent: 'coder' });
    stub.patch('pinnedAg', { machine: 'test-machine', directoryId: DIRECTORY });
    stub.patch('elseAgnt', { machine: 'other-machine', directoryId: DIRECTORY });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(claimed(stub)).toEqual(['pinnedAg']);
    expect(stub.bodies('claim-task')[0]?.engines).toEqual(['claude', 'codex']);
    expect(cli.stdout()).toContain('SKIP elseAgnt runs on codex, which this machine does not have');
  });
});

const KIMI: EndpointProfile = {
  name: 'kimi',
  baseUrl: 'https://api.moonshot.ai/anthropic',
  key: 'sk-made-up-key-0123456789',
  models: {
    fable: 'kimi-k3[1m]',
    opus: 'kimi-k3[1m]',
    sonnet: 'kimi-k3',
    haiku: 'kimi-k3-mini',
    subagent: 'kimi-k3',
  },
  structuredOutputs: false,
};
const DIRECTORY = '11111111-1111-4111-8111-111111111111';
const USAGE_LIMITS = 'machine: test-machine\nusageLimits:\n  fiveHour: 80\n  priority: high\n';

describe('endpoint profiles on a tick', () => {
  it('[cli-215] claims a task on a stored profile with the profile in the claim list and announces it in the catalog', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({ env: PROCESS });
    saveEndpointProfile(cli.test.path('config'), KIMI, false);
    await stub.addTask({ id: 'kimiAAAA', status: 'todo', engine: 'claude:kimi' });
    await stub.addTask({ id: 'claudeAA', status: 'todo' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(claimed(stub).sort()).toEqual(['claudeAA', 'kimiAAAA']);
    for (const body of stub.bodies('claim-task')) {
      expect(body.engines).toEqual(['claude', 'claude:kimi']);
    }
    const [sent] = stub.bodies('set-catalog');
    const catalog = JSON.parse(
      await stub.open(
        bindings.machineDocument('machine.catalog', 'test-machine'),
        sent?.catalog as string,
      ),
    ) as { engines: CatalogEngine[] };
    expect(catalog.engines.map((engine) => engine.id)).toEqual(['claude', 'codex', 'claude:kimi']);
  });

  it('[cli-215] a store that cannot be read is a warning in the tick log and the task waits', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({ env: PROCESS });
    const config = cli.test.path('config');
    mkdirSync(config, { recursive: true });
    writeFileSync(endpointProfilesFile(config), 'not json', { mode: 0o600 });
    await stub.addTask({ id: 'kimiAAAA', status: 'todo', engine: 'claude:kimi' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toMatch(
      /WARN endpoint profiles: .*endpoint-profiles\.json is not valid JSON/,
    );
    expect(cli.stdout()).toContain(
      'SKIP kimiAAAA runs on claude:kimi, which this machine does not have',
    );
    expect(claimed(stub)).toEqual([]);
  });

  it('[cli-216] a reached Claude window holds a Claude task below the threshold and starts a task on a profile', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({ env: PROCESS, config: USAGE_LIMITS });
    saveEndpointProfile(cli.test.path('config'), KIMI, false);
    const { dirs } = buildContext(cli.test.rt, {});
    mkdirSync(dirs.state, { recursive: true });
    writeFileSync(
      path.join(dirs.state, 'usage.json'),
      JSON.stringify({
        fiveHour: {
          utilization: 0.9,
          resetsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
          seenAt: new Date().toISOString(),
        },
      }),
    );
    await stub.addTask({ id: 'claudeLo', status: 'todo', priority: 'low' });
    await stub.addTask({ id: 'kimiLowA', status: 'todo', priority: 'low', engine: 'claude:kimi' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(claimed(stub)).toEqual(['kimiLowA']);
    expect(cli.stdout()).toMatch(/HOLD 1 task\(s\) below high: 5-hour usage 90%/);
  });

  describe('the usage gate of each engine', () => {
    async function withWindow(file: string, rig2: Awaited<ReturnType<typeof rig>>) {
      const { dirs } = buildContext(rig2.cli.test.rt, {});
      mkdirSync(dirs.state, { recursive: true });
      writeFileSync(
        path.join(dirs.state, file),
        JSON.stringify({
          fiveHour: {
            utilization: 0.97,
            resetsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
            seenAt: new Date().toISOString(),
          },
        }),
      );
    }

    async function usageSent(stub: ApiStub) {
      const [sent] = stub.bodies('set-usage');
      return JSON.parse(
        await stub.open(
          bindings.machineDocument('machine.usage', 'test-machine'),
          sent?.usage as string,
        ),
      ) as Record<string, unknown>;
    }

    it('[cli-222] a reached Codex window holds a Codex task below the threshold, names Codex in the log and the document, and starts a Claude task', async () => {
      reported.extra = [CODEX];
      const made = await rig({ env: PROCESS, config: USAGE_LIMITS });
      await withWindow('usage.codex.json', made);
      await made.stub.addTask({ id: 'claudeLo', status: 'todo', priority: 'low' });
      await made.stub.addTask({ id: 'codexLow', status: 'todo', priority: 'low', engine: 'codex' });
      await made.stub.addTask({
        id: 'codexTop',
        status: 'todo',
        priority: 'urgent',
        engine: 'codex',
      });
      expect(await made.cli.run('internal', 'dispatch')).toBe(0);
      expect(claimed(made.stub).sort()).toEqual(['claudeLo', 'codexTop']);
      expect(made.cli.stdout()).toMatch(/HOLD 1 task\(s\) below high: Codex 5-hour usage 97%/);
      const document = await usageSent(made.stub);
      expect(document).toMatchObject({
        engine: 'claude',
        held: 0,
        heldTasks: [],
        engines: { codex: { reached: ['fiveHour'], heldTasks: ['codexLow'] } },
      });
    });

    it.each([
      ['is held by', 'usage.codex.json', ['claudeLo'], ['codexAgentLo'], /HOLD 1 task.*Codex/],
      ['is not held by', 'usage.json', ['codexAgentLo'], [], /HOLD 1 task.*5-hour/],
    ])(
      '[cli-222] a task whose agent says Codex counts as a Codex task: it %s a reached %s window',
      async (_, file, started, heldCodex, hold) => {
        reported.extra = [CODEX];
        const made = await rig({
          env: PROCESS,
          config: `${USAGE_LIMITS}agents:\n  coder:\n    description: writes code\n    tools: [Bash]\n    engine: codex\n`,
        });
        await withWindow(file, made);
        await made.stub.addTask({ id: 'claudeLo', status: 'todo', priority: 'low' });
        await made.stub.addTask({
          id: 'codexAgentLo',
          status: 'todo',
          priority: 'low',
          agent: 'coder',
        });
        expect(await made.cli.run('internal', 'dispatch')).toBe(0);
        expect(claimed(made.stub)).toEqual(started);
        expect(made.cli.stdout()).toMatch(hold);
        const document = await usageSent(made.stub);
        if (heldCodex.length === 0) expect(document).toMatchObject({ heldTasks: ['claudeLo'] });
        else
          expect(document).toMatchObject({
            heldTasks: [],
            engines: { codex: { heldTasks: heldCodex } },
          });
      },
    );

    it('[cli-222] a reached Claude window holds a Claude task and not a Codex task, and a Codex with no readings holds nothing', async () => {
      reported.extra = [CODEX];
      const made = await rig({ env: PROCESS, config: USAGE_LIMITS });
      await withWindow('usage.json', made);
      await made.stub.addTask({ id: 'claudeLo', status: 'todo', priority: 'low' });
      await made.stub.addTask({ id: 'codexLow', status: 'todo', priority: 'low', engine: 'codex' });
      expect(await made.cli.run('internal', 'dispatch')).toBe(0);
      expect(claimed(made.stub)).toEqual(['codexLow']);
      expect(made.cli.stdout()).toMatch(/HOLD 1 task\(s\) below high: 5-hour usage 97%/);
      const document = await usageSent(made.stub);
      expect(document).toMatchObject({ engine: 'claude', heldTasks: ['claudeLo'] });
      expect(document).not.toHaveProperty('engines');
    });
  });

  it('[cli-217] claims a task pinned here on a removed profile so its start can fail, and leaves one carrying only this machine name waiting like an unpinned one', async () => {
    reported.extra = [];
    const { stub, cli } = await rig({ env: PROCESS });
    await stub.addTask({ id: 'pinnedAA', status: 'todo', engine: 'claude:gone' });
    await stub.addTask({ id: 'looseAAA', status: 'todo', engine: 'claude:gone' });
    await stub.addTask({ id: 'elseAAAA', status: 'todo', engine: 'claude:gone' });
    await stub.addTask({ id: 'namedAAA', status: 'todo', engine: 'claude:gone' });
    stub.patch('pinnedAA', { machine: 'test-machine', directoryId: DIRECTORY });
    stub.patch('namedAAA', { machine: 'test-machine' });
    stub.patch('elseAAAA', { machine: 'other-machine', directoryId: DIRECTORY });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(claimed(stub)).toEqual(['pinnedAA']);
    expect(stub.bodies('claim-task')[0]?.engines).toEqual(['claude', 'claude:gone']);
    expect(cli.stdout()).toContain(
      'SKIP looseAAA runs on claude:gone, which this machine does not have',
    );
    expect(cli.stdout()).toContain('SKIP elseAAAA');
    expect(cli.stdout()).toContain(
      'SKIP namedAAA runs on claude:gone, which this machine does not have',
    );
  });
});

describe('the engines in the machine catalog', () => {
  async function published(stub: ApiStub, index: number) {
    const sent = stub.bodies('set-catalog')[index];
    const text = await stub.open(
      bindings.machineDocument('machine.catalog', 'test-machine'),
      sent?.catalog as string,
    );
    return JSON.parse(text) as { engines: CatalogEngine[] };
  }

  it('[cli-161] holds the engines of the registry with their models and efforts, and is sent again when a version changes', async () => {
    const fake: CatalogEngine = {
      id: 'codex',
      version: '0.9.0',
      supported: true,
      models: [
        { id: 'gpt-x', name: 'GPT X', efforts: ['low', 'high'], default: true },
        { id: 'gpt-y', name: 'GPT Y', efforts: [] },
      ],
    };
    reported.extra = [fake];
    const { stub, cli } = await rig({ env: PROCESS });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect((await published(stub, 0)).engines).toEqual([
      { id: 'claude', version: null, supported: true },
      fake,
    ]);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-catalog')).toHaveLength(1);
    reported.extra = [{ ...fake, version: '0.9.1' }];
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-catalog')).toHaveLength(2);
    expect((await published(stub, 1)).engines[1]).toMatchObject({ id: 'codex', version: '0.9.1' });
  });
});
