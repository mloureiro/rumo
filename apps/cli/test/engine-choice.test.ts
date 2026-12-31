import { FEATURES, type CatalogEngine } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { describe, expect, it, vi } from 'vitest';

import type { ApiStub } from './support/api-stub.js';
import { useRig } from './support/harness.js';

const reported = vi.hoisted(() => ({ extra: [] as CatalogEngine[] }));

vi.mock('../src/worker/engines/registry.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/worker/engines/registry.js')>();
  return {
    ...actual,
    localEngines: async (host: Parameters<typeof actual.localEngines>[0]) => [
      ...(await actual.localEngines(host)),
      ...reported.extra,
    ],
  };
});

const rig = useRig();
const PROCESS = { RUMO_WORKER_SPAWN: 'process' } as const;
const WITHOUT_ENGINES = FEATURES.filter((feature) => feature !== 'engines');
const installed = (version: () => string) => (file: string) =>
  file === 'claude'
    ? Promise.resolve({ code: 0, stdout: `${version()} (Claude Code)` })
    : Promise.reject(new Error('exec is not available'));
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
    let version = '2.1.3';
    const { stub, cli } = await rig({ env: PROCESS, exec: installed(() => version) });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect((await published(stub, 0)).engines).toEqual([
      { id: 'claude', version: '2.1.3', supported: true },
      fake,
    ]);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-catalog')).toHaveLength(1);
    version = '2.2.0';
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-catalog')).toHaveLength(2);
    expect((await published(stub, 1)).engines[0]).toEqual({
      id: 'claude',
      version: '2.2.0',
      supported: true,
    });
  });
});
