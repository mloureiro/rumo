import { statSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { codexFamily } from '../src/worker/engines/codex/family.ts';
import type { EngineFamily, EngineHost } from '../src/worker/engines/engine.ts';
import { probesFile, readProbes, recordProbes } from '../src/worker/engines/probe-store.ts';
import { claimableEngines, localEngines } from '../src/worker/engines/registry.ts';
import { tmpDir } from './support/files.ts';
import { useRig } from './support/harness.ts';

type Exec = EngineHost['rt']['exec'];

function hostWith(exec: Exec, stateDir = tmpDir()): EngineHost {
  return { rt: { env: {}, homedir: '/home/me', exec }, configDir: tmpDir(), stateDir };
}

const prints =
  (stdout: string): Exec =>
  () =>
    Promise.resolve({ code: 0, stdout });

describe('the engine probes recorded at worker start', () => {
  it('[cli-189] writes the version of Codex and its verdict to a file only its owner reads, which the claim list then follows', async () => {
    const host = hostWith(prints('codex-cli 0.180.0\n'));
    await recordProbes(host, [codexFamily]);
    expect(readProbes(host.stateDir)).toEqual([
      { id: 'codex', version: '0.180.0', supported: true },
    ]);
    expect(statSync(probesFile(host.stateDir)).mode & 0o777).toBe(0o600);
    expect(claimableEngines(localEngines(host))).toEqual(['claude', 'codex']);
  });

  it.each([
    [
      'one below the minimum',
      prints('codex-cli 0.170.0'),
      '0.170.0',
      false,
      /older than 0\.180\.0/,
    ],
    ['a newer minor', prints('codex-cli 0.183.0'), '0.183.0', true, undefined],
    ['an output with no version', prints('codex'), null, false, /could not be read/],
    [
      'a program that is not there',
      () => Promise.reject(new Error('spawn codex ENOENT')),
      null,
      false,
      /not installed/,
    ],
    [
      'a program that times out',
      () => Promise.reject(new Error('timed out after 10000 ms')),
      null,
      false,
      /not installed/,
    ],
    [
      'a program that fails',
      () => Promise.resolve({ code: 1, stdout: '' }),
      null,
      false,
      /not installed/,
    ],
  ])('[cli-189] records %s', async (_, exec, version, supported, problem) => {
    const host = hostWith(exec);
    await recordProbes(host, [codexFamily]);
    const [entry] = readProbes(host.stateDir) ?? [];
    expect(entry).toMatchObject({ id: 'codex', version, supported });
    if (problem === undefined) expect(entry).not.toHaveProperty('problem');
    else expect(entry?.problem).toMatch(problem);
    expect(claimableEngines(localEngines(host)).includes('codex')).toBe(supported);
  });

  it('[cli-189] a family whose probe throws gets the default of an engine nobody has probed, and the file is still written', async () => {
    const broken: EngineFamily = {
      id: 'codex',
      select: () => {
        throw new Error('no engine');
      },
    };
    const host = hostWith(prints(''));
    await recordProbes(host, [broken]);
    expect(readProbes(host.stateDir)).toEqual([
      {
        id: 'codex',
        version: null,
        supported: false,
        problem: 'not probed yet: restart the worker',
      },
    ]);
  });

  it('[cli-189] without a file, or with one that cannot be read, Codex stays out of the claim list and Claude stays in it', () => {
    const host = hostWith(prints(''));
    expect(readProbes(host.stateDir)).toBeNull();
    expect(localEngines(host).map((entry) => [entry.id, entry.supported])).toEqual([
      ['claude', true],
      ['codex', false],
    ]);
    expect(claimableEngines(localEngines(host))).toEqual(['claude']);
  });
});

describe('a dispatch tick and the engine programs', () => {
  const rig = useRig();
  const PROCESS = { RUMO_WORKER_SPAWN: 'process' } as const;

  it('[cli-190] reads the recorded probes and spawns no program, so it claims a Codex task once the file says Codex is there', async () => {
    const calls: string[] = [];
    const { stub, cli } = await rig({
      env: PROCESS,
      exec: (file) => {
        calls.push(file);
        return Promise.reject(new Error(`the tick ran ${file}`));
      },
    });
    await stub.addTask({ id: 'codexAAA', status: 'todo', engine: 'codex' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('claim-task')).toEqual([]);
    await recordProbes({ ...hostWith(prints('codex-cli 0.180.0'), cli.test.path('state')) }, [
      codexFamily,
    ]);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('claim-task').map((body) => body.id)).toEqual(['codexAAA']);
    expect(stub.bodies('claim-task')[0]?.engines).toEqual(['claude', 'codex']);
    expect(calls).toEqual([]);
  });
});
