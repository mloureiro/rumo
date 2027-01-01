import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { catalogDocument } from '../src/dispatch/catalog.ts';
import { codexFamily } from '../src/worker/engines/codex/family.ts';
import type { EngineFamily, EngineHost, ProcessStarter } from '../src/worker/engines/engine.ts';
import { probesFile, readProbes, recordProbes } from '../src/worker/engines/probe-store.ts';
import { claimableEngines, localEngines } from '../src/worker/engines/registry.ts';
import { tmpDir } from './support/files.ts';
import { useRig } from './support/harness.ts';
import {
  fakeCodexStarter,
  readFakeLog,
  writeScenario,
  type FakeScenario,
} from './support/fake-codex.ts';

type Exec = EngineHost['rt']['exec'];

function appServer(scenario: FakeScenario): { start: ProcessStarter; log: string } {
  const files = tmpDir();
  const scenarioFile = path.join(files, 'scenario.json');
  const log = path.join(files, 'requests.jsonl');
  writeScenario(scenarioFile, scenario);
  return { start: fakeCodexStarter(scenarioFile, log), log };
}

const NO_MODELS: FakeScenario = {
  answers: { 'model/list': { error: { code: -32000, message: 'no models' } } },
};

function hostWith(
  exec: Exec,
  stateDir = tmpDir(),
  start: ProcessStarter = appServer(NO_MODELS).start,
): EngineHost {
  return { rt: { env: {}, homedir: tmpDir(), exec }, configDir: tmpDir(), stateDir, start };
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

const model = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  model: id,
  displayName: `Name of ${id}`,
  hidden: false,
  isDefault: false,
  supportedReasoningEfforts: [{ reasoningEffort: 'low', description: '' }],
  ...fields,
});

describe('the Codex models recorded at worker start', () => {
  const codexAt = prints('codex-cli 0.180.0');

  it('[cli-225] reads every page of model/list, leaves the hidden models out and keeps the efforts the contract knows, and the catalog sends them', async () => {
    const { start, log } = appServer({
      answers: {
        'model/list': [
          {
            result: {
              data: [
                model('gpt-5.2', {
                  displayName: 'GPT-5.2',
                  isDefault: true,
                  supportedReasoningEfforts: ['high', 'minimal', 'low', 'low'].map((effort) => ({
                    reasoningEffort: effort,
                    description: '',
                  })),
                }),
                model('gpt-hidden', { hidden: true }),
              ],
              nextCursor: 'second',
            },
          },
          { result: { data: [model('gpt-mini', { displayName: '  ' })], nextCursor: null } },
        ],
      },
    });
    const host = hostWith(codexAt, tmpDir(), start);
    await recordProbes(host, [codexFamily]);
    const expected = [
      { id: 'gpt-5.2', name: 'GPT-5.2', efforts: ['low', 'high'], default: true },
      { id: 'gpt-mini', name: 'gpt-mini', efforts: ['low'] },
    ];
    expect(readProbes(host.stateDir)).toEqual([
      { id: 'codex', version: '0.180.0', supported: true, models: expected },
    ]);
    const asked = readFakeLog(log).filter((entry) => entry.method === 'model/list');
    expect(asked.map((entry) => (entry.params as { cursor: unknown }).cursor)).toEqual([
      null,
      'second',
    ]);
    expect(localEngines(host).find((entry) => entry.id === 'codex')?.models).toEqual(expected);
  });

  it('[cli-225] a model/list that fails, answers nothing usable or lists no model leaves models out and keeps the version', async () => {
    for (const scenario of [
      NO_MODELS,
      { answers: { 'model/list': { result: { nope: true } } } },
      { answers: { 'model/list': { result: { data: [], nextCursor: null } } } },
      { answers: { 'model/list': { exit: 1 } } },
    ] satisfies FakeScenario[]) {
      const host = hostWith(codexAt, tmpDir(), appServer(scenario).start);
      await recordProbes(host, [codexFamily]);
      expect(readProbes(host.stateDir)).toEqual([
        { id: 'codex', version: '0.180.0', supported: true },
      ]);
    }
  });

  it('[cli-225] opens no app-server for a Codex that is missing or too old', async () => {
    for (const exec of [prints('codex-cli 0.170.0'), () => Promise.reject(new Error('ENOENT'))]) {
      const { start, log } = appServer({});
      const host = hostWith(exec, tmpDir(), start);
      await recordProbes(host, [codexFamily]);
      expect(readFakeLog(log)).toEqual([]);
      expect(readProbes(host.stateDir)?.[0]).not.toHaveProperty('models');
    }
  });
});

describe('the skills of Codex in the machine catalog', () => {
  const engines = (supported: boolean) => [
    { id: 'claude', version: null, supported: true },
    { id: 'codex', version: '0.180.0', supported },
  ];

  function skill(root: string, name: string, description: string): void {
    const folder = path.join(root, '.agents', 'skills', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'SKILL.md'), `---\ndescription: ${description}\n---\n\nBody\n`);
  }

  function world() {
    const home = tmpDir();
    const claude = tmpDir();
    const project = tmpDir();
    const host: EngineHost = {
      rt: { env: { CLAUDE_CONFIG_DIR: claude }, homedir: home, exec: prints('') },
      configDir: tmpDir(),
      stateDir: tmpDir(),
    };
    mkdirSync(path.join(claude, 'skills', 'review'), { recursive: true });
    writeFileSync(
      path.join(claude, 'skills', 'review', 'SKILL.md'),
      '---\ndescription: Claude review\n---\n',
    );
    return { home, claude, project, host };
  }

  const parse = (text: string) =>
    JSON.parse(text) as {
      skills: { name: string }[];
      dirs: Record<string, unknown>;
      engineSkills?: { codex: { skills: unknown[]; dirs: Record<string, unknown[]> } };
    };

  it('[cli-227] lists the skills under the .agents folder of the home and of each listed directory as the skills of Codex, beside the unchanged ones of Claude Code', () => {
    const { home, project, host } = world();
    skill(home, 'plan', 'Plans');
    skill(home, 'shared', 'In the home');
    skill(project, 'shared', 'Also in the project');
    skill(project, 'own', 'Only here');
    const document = parse(catalogDocument(host, [project], [], engines(true)));
    expect(document.skills).toEqual([{ name: 'review', description: 'Claude review' }]);
    expect(document.dirs).toEqual({});
    expect(document.engineSkills).toEqual({
      codex: {
        skills: [
          { name: 'plan', description: 'Plans' },
          { name: 'shared', description: 'In the home' },
        ],
        dirs: { [project]: [{ name: 'own', description: 'Only here' }] },
      },
    });
  });

  it('[cli-227] has no Codex skills when Codex is not supported', () => {
    const { home, project, host } = world();
    skill(home, 'plan', 'Plans');
    skill(project, 'own', 'Only here');
    expect(parse(catalogDocument(host, [project], [], engines(false)))).not.toHaveProperty(
      'engineSkills',
    );
  });

  it('[cli-227] drops the descriptions of the Codex skills too when the document is over its sealed cap', () => {
    const { home, host } = world();
    for (let index = 0; index < 1_500; index += 1) {
      skill(home, `s${index}`, `"${'x'.repeat(190)} ${index}"`);
    }
    const document = parse(catalogDocument(host, [], [], engines(true)));
    expect(document.engineSkills?.codex.skills).toHaveLength(1_500);
    expect(
      document.engineSkills?.codex.skills.every(
        (entry) => (entry as { description: unknown }).description === null,
      ),
    ).toBe(true);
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
