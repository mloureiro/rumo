import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '../src/commands/program.js';
import {
  MAX_ENDPOINT_PROFILES,
  checkBaseUrl,
  readEndpointProfiles,
} from '../src/worker/engines/claude/profiles.js';
import { testRuntime, type TestRuntime, type TestRuntimeOptions } from './support/runtime.js';

const KEY = 'sk-made-up-key-0123456789';
const URL = 'https://api.moonshot.ai/anthropic';

const runtimes: TestRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.dispose();
});

function runtime(options: TestRuntimeOptions = {}): TestRuntime {
  const created = testRuntime(options);
  runtimes.push(created);
  return created;
}

function keyFile(test: TestRuntime, key = KEY, name = 'key'): string {
  const file = test.path(name);
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  return file;
}

function storeOf(test: TestRuntime): string {
  return test.path('config', 'endpoint-profiles.json');
}

async function add(test: TestRuntime, name: string, ...args: string[]): Promise<number> {
  return runCli(
    [
      'engines',
      'profile',
      'add',
      name,
      '--base-url',
      URL,
      '--key-file',
      keyFile(test, KEY, `key-${name}`),
      ...args,
    ],
    test.rt,
  );
}

const ALL_MODELS = ['--model', 'kimi-k3[1m]'];

describe('rumo engines profile', () => {
  it('[cli-195] saves the profile with mode 600 and lists it without any byte of the key', async () => {
    const test = runtime();
    expect(
      await add(
        test,
        'kimi',
        '--fable',
        'kimi-k3[1m]',
        '--opus',
        'kimi-k3',
        '--sonnet',
        'kimi-k2',
        '--haiku',
        'kimi-k2-mini',
        '--subagent',
        'kimi-k2-sub',
      ),
    ).toBe(0);
    expect(test.captured.stdout).toBe(
      'endpoint profile kimi saved: tasks run on it with --engine claude:kimi\n',
    );
    expect(statSync(storeOf(test)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(storeOf(test), 'utf8'))).toMatchObject({
      version: 1,
      profiles: { kimi: { baseUrl: URL, key: KEY, structuredOutputs: false } },
    });

    test.captured.stdout = '';
    expect(await runCli(['engines', 'profile', 'list'], test.rt)).toBe(0);
    expect(test.captured.stdout).toBe(
      [
        `kimi  claude:kimi  ${URL}`,
        '  fable kimi-k3[1m] · opus kimi-k3 · sonnet kimi-k2 · haiku kimi-k2-mini · subagent kimi-k2-sub',
        '  structured outputs off',
        '  key set',
        '',
      ].join('\n'),
    );

    test.captured.stdout = '';
    expect(await runCli(['engines', 'profile', 'list', '--json'], test.rt)).toBe(0);
    expect(JSON.parse(test.captured.stdout)).toEqual([
      {
        name: 'kimi',
        engine: 'claude:kimi',
        baseUrl: URL,
        models: {
          fable: 'kimi-k3[1m]',
          opus: 'kimi-k3',
          sonnet: 'kimi-k2',
          haiku: 'kimi-k2-mini',
          subagent: 'kimi-k2-sub',
        },
        structuredOutputs: false,
        key: 'set',
      },
    ]);
    expect(test.captured.stdout + test.captured.stderr).not.toContain(KEY.slice(3, 12));
  });

  it('[cli-196] asks for the key only once name, URL, models, existing name and limit pass', async () => {
    const test = runtime({ prompts: { secret: [KEY, KEY, KEY, KEY] } });
    const ask = (name: string, url = URL, ...args: string[]) =>
      runCli(
        ['engines', 'profile', 'add', name, '--base-url', url, ...ALL_MODELS, ...args],
        test.rt,
      );
    expect(await ask('Kimi')).toBe(2);
    expect(await ask('kimi', 'https://api.kimi.com/coding')).toBe(2);
    expect(await ask('kimi', URL, '--opus', 'bad model')).toBe(2);
    expect(test.asked).toEqual([]);

    for (let index = 0; index < MAX_ENDPOINT_PROFILES; index += 1) {
      expect(await add(test, `p${index}`, ...ALL_MODELS)).toBe(0);
    }
    expect(await ask('p0')).toBe(2);
    expect(await ask('one-too-many')).toBe(2);
    expect(test.asked).toEqual([]);
    expect(await ask('p0', URL, '--replace')).toBe(0);
    expect(test.asked).toEqual(['Key for p0']);
  });

  it('[cli-196] asks for the key through the secret prompt and is a usage error with no prompt and no key file', async () => {
    const asking = runtime({ prompts: { secret: [KEY] } });
    expect(
      await runCli(
        ['engines', 'profile', 'add', 'kimi', '--base-url', URL, ...ALL_MODELS],
        asking.rt,
      ),
    ).toBe(0);
    expect(asking.asked).toEqual(['Key for kimi']);
    expect(readEndpointProfiles(asking.path('config')).profiles[0]?.key).toBe(KEY);

    const silent = runtime();
    expect(
      await runCli(
        ['engines', 'profile', 'add', 'kimi', '--base-url', URL, ...ALL_MODELS],
        silent.rt,
      ),
    ).toBe(2);
    expect(silent.captured.stderr).toMatch(/--key-file is required/);
    expect(existsSync(storeOf(silent))).toBe(false);

    const flag = runtime({ prompts: { secret: [KEY] } });
    expect(
      await runCli(
        ['engines', 'profile', 'add', 'kimi', '--base-url', URL, ...ALL_MODELS, '--key', KEY],
        flag.rt,
      ),
    ).toBe(2);
    expect(existsSync(storeOf(flag))).toBe(false);
  });

  it('[cli-197] fills the unset aliases from --model and refuses a missing alias naming the flags', async () => {
    const test = runtime();
    expect(await add(test, 'kimi', '--model', 'kimi-k3', '--haiku', 'kimi-k2-mini')).toBe(0);
    expect(readEndpointProfiles(test.path('config')).profiles[0]?.models).toEqual({
      fable: 'kimi-k3',
      opus: 'kimi-k3',
      sonnet: 'kimi-k3',
      haiku: 'kimi-k2-mini',
      subagent: 'kimi-k3',
    });

    const partial = runtime();
    expect(await add(partial, 'kimi', '--opus', 'kimi-k3', '--sonnet', 'kimi-k3')).toBe(2);
    expect(partial.captured.stderr).toContain('--fable, --haiku, --subagent');
    expect(existsSync(storeOf(partial))).toBe(false);
  });

  it('[cli-198] checks the base URL', () => {
    expect(checkBaseUrl('https://api.moonshot.ai/anthropic')).toBe(URL);
    expect(checkBaseUrl('https://api.moonshot.ai/anthropic/')).toBe(URL);
    expect(checkBaseUrl('https://gateway.example.com/')).toBe('https://gateway.example.com');
    expect(checkBaseUrl('http://localhost:4000')).toBe('http://localhost:4000');
    expect(checkBaseUrl('http://127.0.0.1:4000/v1')).toBe('http://127.0.0.1:4000/v1');
    expect(checkBaseUrl('http://[::1]:4000')).toBe('http://[::1]:4000');

    for (const refused of [
      'http://example.com',
      'ftp://example.com',
      'not a url',
      'https://user:pass@example.com',
      'https://user@example.com',
      'https://example.com/v1?token=abc',
      'https://example.com/v1#frag',
      'https://example.com/v1?',
    ]) {
      expect(() => checkBaseUrl(refused), refused).toThrow();
    }
    for (const kimiCode of ['https://api.kimi.ai/coding/', 'https://api.kimi.com/coding/']) {
      expect(() => checkBaseUrl(kimiCode)).toThrow(
        /Open Platform URL https:\/\/api\.moonshot\.ai\/anthropic/,
      );
    }
  });

  it('[cli-198] reads a store whose URL carries user info as no version 1 file', async () => {
    const test = runtime();
    expect(await add(test, 'kimi', ...ALL_MODELS)).toBe(0);
    const stored = readFileSync(storeOf(test), 'utf8').replace(
      URL,
      'https://user:secret@gateway.example/anthropic',
    );
    writeFileSync(storeOf(test), stored, { mode: 0o600 });

    const read = readEndpointProfiles(test.path('config'));
    expect(read.profiles).toEqual([]);
    expect(read.problem).toContain('is not a version 1 endpoint profiles file');
    expect(read.problem).not.toContain('secret');
  });

  it('[cli-199] refuses an existing name without --replace, replaces with it and removes', async () => {
    const test = runtime();
    expect(await add(test, 'kimi', ...ALL_MODELS)).toBe(0);
    expect(await add(test, 'kimi', '--model', 'other-model')).toBe(2);
    expect(test.captured.stderr).toMatch(/pass --replace/);
    expect(readEndpointProfiles(test.path('config')).profiles[0]?.models.opus).toBe('kimi-k3[1m]');

    expect(await add(test, 'kimi', '--model', 'other-model', '--replace')).toBe(0);
    expect(readEndpointProfiles(test.path('config')).profiles[0]?.models.opus).toBe('other-model');

    test.captured.stdout = '';
    expect(await runCli(['engines', 'profile', 'remove', 'kimi'], test.rt)).toBe(0);
    expect(readEndpointProfiles(test.path('config')).profiles).toEqual([]);

    test.captured.stderr = '';
    expect(await runCli(['engines', 'profile', 'remove', 'kimi'], test.rt)).toBe(2);
    expect(test.captured.stderr).toMatch(/no endpoint profile "kimi"/);
  });

  it('[cli-200] reports a store with mode 644 with the chmod fix and yields no profiles', async () => {
    const test = runtime();
    expect(await add(test, 'kimi', ...ALL_MODELS)).toBe(0);
    chmodSync(storeOf(test), 0o644);

    const read = readEndpointProfiles(test.path('config'));
    expect(read.profiles).toEqual([]);
    expect(read.problem).toContain(`chmod 600 ${storeOf(test)}`);

    test.captured.stderr = '';
    expect(await runCli(['engines', 'profile', 'list'], test.rt)).toBe(1);
    expect(test.captured.stderr).toContain(`chmod 600 ${storeOf(test)}`);
    expect(test.captured.stderr).not.toContain(KEY);
  });

  it('[cli-201] refuses add and remove inside a board run and writes nothing on --dry-run', async () => {
    const inRun = runtime({ env: { RUMO_TASK: 'T1' } });
    expect(await add(inRun, 'kimi', ...ALL_MODELS)).toBe(2);
    expect(inRun.captured.stderr).toMatch(/not available inside a board run/);
    expect(await runCli(['engines', 'profile', 'remove', 'kimi'], inRun.rt)).toBe(2);
    expect(existsSync(storeOf(inRun))).toBe(false);

    const dry = runtime();
    expect(await add(dry, 'kimi', ...ALL_MODELS, '--dry-run')).toBe(0);
    expect(dry.captured.stdout).toBe('DRY save endpoint profile kimi\n');
    expect(existsSync(storeOf(dry))).toBe(false);

    expect(await add(dry, 'kimi', ...ALL_MODELS)).toBe(0);
    dry.captured.stdout = '';
    expect(await runCli(['engines', 'profile', 'remove', 'kimi', '--dry-run'], dry.rt)).toBe(0);
    expect(dry.captured.stdout).toBe('DRY remove endpoint profile kimi\n');
    expect(readEndpointProfiles(dry.path('config')).profiles).toHaveLength(1);
  });

  it('[cli-202] refuses the 17th profile', async () => {
    const test = runtime();
    for (let index = 0; index < MAX_ENDPOINT_PROFILES; index += 1) {
      expect(await add(test, `p${index}`, ...ALL_MODELS)).toBe(0);
    }
    expect(await add(test, 'one-too-many', ...ALL_MODELS)).toBe(2);
    expect(test.captured.stderr).toMatch(/at most 16 endpoint profiles/);
    expect(readEndpointProfiles(test.path('config')).profiles).toHaveLength(16);
  });
});
