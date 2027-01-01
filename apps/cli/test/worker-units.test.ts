import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { bindings, deriveKeys, generateDataKey, isEnvelope, open, type Keys } from '@rumo/sealing';
import { describe, expect, it } from 'vitest';

import { buildContext } from '../src/commands/context.js';
import type { OpenNote, OpenTask } from '../src/commands/tasks/open.js';
import { localTime } from '../src/domain/time.js';
import type { WatchDef } from '../src/watch/store.js';
import { createRunRecords } from '../src/dispatch/run-record.js';
import { QUESTION_FILE_SHAPE, QUESTION_LIMITS } from '../src/domain/questions.js';
import { execFileText } from '../src/runtime.js';
import {
  autoTitle,
  checkTitle,
  matchTitleRule,
  parseTitleRules,
  titleQuestion,
} from '../src/worker/auto-title.js';
import { smallModelTitleWriter, titleArguments } from '../src/worker/engines/claude/title.js';
import { probeClaude } from '../src/worker/engines/claude/probe.js';
import { parseHookInput, runHook } from '../src/worker/hook.js';
import {
  AGENT_PERMISSION_MODE,
  USER_PERMISSION_MODE,
  claudeArguments,
  expandRule,
} from '../src/worker/engines/claude/invocation.js';
import { MAX_PARK_MS, MIN_PARK_MS, PARK_GRACE_MS, parkPlan } from '../src/worker/park.js';
import { planRun } from '../src/worker/plan.js';
import { CONTINUE_PROMPT } from '../src/worker/prompt.js';
import {
  SET_NAMES,
  STRIPPED_NAMES,
  endpointEnvironment,
} from '../src/worker/engines/claude/profile-environment.js';
import {
  endpointProfilesFile,
  saveEndpointProfile,
  type EndpointProfile,
} from '../src/worker/engines/claude/profiles.js';
import { claimableEngines, localEngines, selectEngine } from '../src/worker/engines/registry.js';
import { fileUsageStore, sameReading } from '../src/worker/rate-limit.js';
import { boardRules, SUGGESTED_REPLY_CLOSE, SUGGESTED_REPLY_OPEN } from '../src/worker/rules.js';
import { createEndedInStore, listedCover } from '../src/worker/ended-in.js';
import { createSessionStore } from '../src/worker/sessions.js';
import { truncateUtf8 } from '../src/worker/stream.js';
import {
  condense,
  createClaudeTranslator,
  mainContext,
  parseLine,
  rateLimitIn,
} from '../src/worker/engines/claude/translate.js';
import {
  TRANSCRIPT_BYTE_LIMIT,
  TRANSCRIPT_EVENT_LIMIT,
  createTranscript,
  sealedBytes,
  type TranscriptSink,
} from '../src/worker/transcript.js';
import { createWorktreeLocks, lockReason } from '../src/worker/worktree-locks.js';
import { limitReached } from '../src/worker/run.js';
import { useRig } from './support/harness.js';
import { tmpDir } from './support/files.js';

const rig = useRig();
const TASK = 'taskAAAA';
const SESSION = '11111111-1111-4111-8111-111111111111';
const OTHER_SESSION = '22222222-2222-4222-8222-222222222222';

async function keys(): Promise<Keys> {
  return deriveKeys(generateDataKey(), 'owner');
}

interface Posted {
  runId: string;
  sessionId: string | null;
  events: { seq: number; kind: string; data: string; output?: string }[];
}

async function sink(overrides: Partial<TranscriptSink> = {}) {
  const posted: Posted[] = [];
  const sealingKeys = await keys();
  const value: TranscriptSink = {
    keys: sealingKeys,
    taskId: TASK,
    runId: 'run-aaaaaaaa',
    startedAt: new Date(0).toISOString(),
    sessionId: SESSION,
    resumed: false,
    post: (request) => {
      posted.push(request as unknown as Posted);
      return Promise.resolve(null);
    },
    log: () => undefined,
    now: () => new Date(0),
    reportContext: true,
    windowOf: () => null,
    ...overrides,
  };
  return { value, posted, keys: sealingKeys };
}

const text = (body: string) => ({ kind: 'text' as const, parent: null, data: { text: body } });

function note(author: string, body: string | null, unreadable = false): OpenNote {
  return {
    id: `n-${author}-${String(body)}`,
    author,
    kind: 'comment',
    createdAt: '2026-01-01T00:00:00.000Z',
    text: body,
    questions: null,
    answers: null,
    questionNoteId: null,
    deliveredAt: null,
    suggestion: null,
    unreadable,
  };
}

describe('the stream of the agent', () => {
  it('[cli-077] turns assistant blocks, tool calls and their results into transcript drafts', () => {
    const assistant = parseLine(
      JSON.stringify({
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          content: [
            { type: 'text', text: 'hello' },
            { type: 'thinking', thinking: 'hm' },
            { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
          ],
        },
      }),
    );
    const drafts = condense(assistant ?? {});
    expect(drafts.map((draft) => draft.kind)).toEqual(['text', 'thinking', 'tool_use']);
    expect(drafts[2]?.data).toMatchObject({ id: 'toolu_1', name: 'Bash' });
    const result = condense(
      parseLine(
        JSON.stringify({
          type: 'user',
          message: {
            content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a\nb' }],
          },
        }),
      ) ?? {},
    );
    expect(result).toEqual([
      expect.objectContaining({
        kind: 'tool_result',
        output: 'a\nb',
        data: { toolUseId: 'toolu_1', isError: false, size: 3 },
      }),
    ]);
    expect(condense({ type: 'system', subtype: 'init' })).toEqual([]);
    expect(parseLine('not json')).toBeNull();
  });

  it('[cli-077] cuts a long text on a character boundary and keeps an output within its bound', () => {
    const cut = truncateUtf8('é'.repeat(10), 5);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(5);
    expect(cut).toBe('éé');
    const big = condense({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(300_000) }],
      },
    });
    expect(big[0]?.output).toHaveLength(256 * 1024);
  });

  it('[cli-078] reads the context only from the main agent and ignores empty usage reports', () => {
    const main = (usage: unknown, parent: string | null = null) => ({
      type: 'assistant',
      parent_tool_use_id: parent,
      message: { model: 'm', usage },
    });
    expect(
      mainContext(
        main({ input_tokens: 40_000, cache_read_input_tokens: 10_000, output_tokens: 7 }),
      ),
    ).toEqual({ used: 50_000, model: 'm' });
    expect(mainContext(main({ input_tokens: 4_321 }, 'toolu_sub'))).toBeNull();
    expect(mainContext(main({ input_tokens: 0, output_tokens: 0 }))).toBeNull();
    expect(mainContext({ type: 'user' })).toBeNull();
  });
});

describe('the Claude engine translator', () => {
  const init = JSON.stringify({
    type: 'system',
    subtype: 'init',
    session_id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
    model: 'model-a[1m]',
  });
  const result = JSON.stringify({
    type: 'result',
    is_error: false,
    result: 'done',
    modelUsage: { 'model-a[1m]': { contextWindow: 1_000_000 } },
  });

  it.each([
    [
      'a result line gives the windows, then the drafts, then the end of the turn',
      [init, result],
      [
        { kind: 'session', id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
        { kind: 'windows', model: 'model-a[1m]' },
        { kind: 'drafts' },
        { kind: 'turn-ended', text: 'done', isError: false },
      ],
    ],
    [
      'a result that is not a string ends the turn with no reply',
      [JSON.stringify({ type: 'result', is_error: false, result: 42 })],
      [{ kind: 'windows' }, { kind: 'drafts' }, { kind: 'turn-ended', text: '', isError: false }],
    ],
    [
      'a replayed user line is taken',
      [JSON.stringify({ type: 'user', isReplay: true, uuid: 'u-1', message: { content: [] } })],
      [{ kind: 'taken', id: 'u-1' }],
    ],
    ['an unreadable line gives nothing', ['not json', '[]'], []],
  ])('[cli-155] %s', (_, lines, expected) => {
    const translate = createClaudeTranslator();
    const events = lines.flatMap((line) => translate(line));
    expect(events).toHaveLength(expected.length);
    expected.forEach((event, index) => {
      expect(events[index]).toMatchObject(event);
    });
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

describe('the environment of an endpoint profile run', () => {
  const inherited = {
    PATH: '/usr/bin',
    HOME: '/srv/ana',
    RUMO_TASK: 'taskAAAA',
    ANTHROPIC_MODEL: 'made-up',
    ANTHROPIC_CUSTOM_HEADERS: 'x-made-up: 1',
    ANTHROPIC_API_KEY: 'made-up-anthropic-key',
    ANTHROPIC_BASE_URL: 'https://gateway.invalid',
    CLAUDE_CODE_OAUTH_TOKEN: 'made-up-oauth',
    CLAUDE_CODE_USE_BEDROCK: '1',
    CLAUDE_CODE_EFFORT_LEVEL: 'max',
    CLAUDE_CODE_SUBAGENT_MODEL: 'made-up',
    CLAUDE_CODE_MAX_CONTEXT_TOKENS: '1',
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1',
    CLAUDE_CODE_USE_VERTEX: '1',
    CLAUDE_CODE_USE_FOUNDRY: '1',
  };
  const expected = {
    PATH: '/usr/bin',
    HOME: '/srv/ana',
    RUMO_TASK: 'taskAAAA',
    ANTHROPIC_BASE_URL: 'https://api.moonshot.ai/anthropic',
    ANTHROPIC_AUTH_TOKEN: 'sk-made-up-key-0123456789',
    ANTHROPIC_API_KEY: '',
    ANTHROPIC_DEFAULT_FABLE_MODEL: 'kimi-k3[1m]',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'kimi-k3[1m]',
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'kimi-k3',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'kimi-k3-mini',
    CLAUDE_CODE_SUBAGENT_MODEL: 'kimi-k3',
    DISABLE_TELEMETRY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
  };

  it('[cli-203] is the neutral environment without every inherited endpoint and login variable, plus exactly the profile set', () => {
    expect(endpointEnvironment(inherited, KIMI)).toEqual({
      ...expected,
      CLAUDE_CODE_DISABLE_STRUCTURED_OUTPUTS: '1',
    });
    expect(endpointEnvironment(inherited, { ...KIMI, structuredOutputs: true })).toEqual(expected);
    expect(Object.keys(expected)).toEqual(
      expect.arrayContaining([...SET_NAMES, 'PATH', 'HOME', 'RUMO_TASK']),
    );
    for (const name of STRIPPED_NAMES) {
      if (!SET_NAMES.includes(name as (typeof SET_NAMES)[number])) {
        expect(endpointEnvironment(inherited, KIMI)).not.toHaveProperty(name);
      }
    }
  });

  it('[cli-204] refuses a base URL without a key beside it and never puts the key in the refusal', () => {
    expect(() => endpointEnvironment(inherited, { ...KIMI, key: '' })).toThrow(
      'refusing to start: ANTHROPIC_BASE_URL without ANTHROPIC_AUTH_TOKEN would send the Claude login to https://api.moonshot.ai/anthropic',
    );
    expect(() => endpointEnvironment({}, { ...KIMI, key: '' })).toThrow(/refusing to start/);
  });
});

describe('the engine registry', () => {
  const host = {
    rt: { env: {}, homedir: '/srv/ana', exec: execFileText },
    configDir: tmpDir(),
    stateDir: '/tmp/state',
  };
  const UNPROBED_CODEX = {
    id: 'codex',
    version: null,
    supported: false,
    problem: 'not probed yet: restart the worker',
  };

  it.each([
    ['null', null],
    ['claude', 'claude'],
  ])('[cli-156] %s picks Claude Code', (_, value) => {
    expect(selectEngine(value, host).value).toBe('claude');
  });

  it.each([
    ['2.1.3 (Claude Code)\n', 0, { installed: true, version: '2.1.3' }],
    ['', 0, { installed: true, version: null }],
    ['command failed', 1, { installed: false, version: null }],
  ])('[cli-153] probes the program: %j exit %i', async (stdout, code, expected) => {
    expect(await probeClaude(async () => ({ code, stdout }))).toEqual(expected);
  });

  it('[cli-153] probes a program that is not installed as absent', async () => {
    const missing = async (): Promise<never> => {
      throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
    };
    expect(await probeClaude(missing)).toEqual({ installed: false, version: null });
  });

  it('[cli-158] reports the engines of this machine without running any program, keeps an engine that was never probed out of the claim list and claims Claude Code always', () => {
    const spawned: string[] = [];
    const watched = {
      ...host,
      stateDir: tmpDir(),
      rt: {
        ...host.rt,
        exec: async (file: string) => {
          spawned.push(file);
          return { code: 0, stdout: '' };
        },
      },
    };
    const listed = localEngines(watched);
    expect(listed).toEqual([
      { id: 'claude', version: null, supported: true },
      {
        id: 'codex',
        version: null,
        supported: false,
        problem: 'not probed yet: restart the worker',
      },
    ]);
    expect(spawned).toEqual([]);
    expect(claimableEngines(listed)).toEqual(['claude']);
    expect(claimableEngines([])).toEqual(['claude']);
    expect(
      claimableEngines([
        ...listed,
        { id: 'codex', version: '0.9.0', supported: true },
        { id: 'other', version: null, supported: false },
      ]),
    ).toEqual(['claude', 'codex']);
  });

  it('[cli-213] lists each stored profile after the families with the Claude version and its alias models, and runs nothing', () => {
    const configDir = tmpDir();
    saveEndpointProfile(configDir, KIMI, false);
    const spawned: string[] = [];
    const listed = localEngines(
      {
        ...host,
        configDir,
        rt: {
          ...host.rt,
          exec: async (file: string) => {
            spawned.push(file);
            return { code: 0, stdout: '' };
          },
        },
      },
      () => undefined,
    );
    expect(listed).toEqual([
      { id: 'claude', version: null, supported: true },
      UNPROBED_CODEX,
      {
        id: 'claude:kimi',
        version: null,
        supported: true,
        models: [
          { id: 'fable', name: 'kimi-k3[1m]', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { id: 'opus', name: 'kimi-k3[1m]', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { id: 'sonnet', name: 'kimi-k3', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { id: 'haiku', name: 'kimi-k3-mini', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
        ],
      },
    ]);
    expect(spawned).toEqual([]);
    expect(claimableEngines(listed)).toEqual(['claude', 'claude:kimi']);
  });

  it('[cli-214] an unreadable profile store lists no profile and warns once with its problem', () => {
    const configDir = tmpDir();
    writeFileSync(endpointProfilesFile(configDir), '{}', { mode: 0o600 });
    const warnings: string[] = [];
    const listed = localEngines({ ...host, configDir }, (line) => warnings.push(line));
    expect(listed).toEqual([{ id: 'claude', version: null, supported: true }, UNPROBED_CODEX]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^endpoint profiles: .*endpoint-profiles\.json is not a version 1/);
  });

  it.each([
    ['an endpoint profile', 'claude:kimi', /kimi/],
    ['an unknown engine', 'gemini', /gemini/],
    ['a value outside the grammar', 'Bad', /not valid/],
  ])('[cli-156] refuses %s', (_, value, message) => {
    expect(() => selectEngine(value, host)).toThrow(message);
  });
});

describe('the transcript uploader', () => {
  it('[cli-077] seals every event and its output and sends them in order', async () => {
    const { value, posted, keys: sealing } = await sink();
    const transcript = createTranscript(value);
    transcript.add([
      text('one'),
      {
        kind: 'tool_result',
        parent: null,
        data: { toolUseId: 't' },
        output: 'long output',
      },
    ]);
    await transcript.flush();
    const [batch] = posted;
    expect(batch?.events.map((event) => event.seq)).toEqual([0, 1]);
    for (const event of batch?.events ?? []) expect(isEnvelope(event.data)).toBe(true);
    expect(isEnvelope(batch?.events[1]?.output ?? '')).toBe(true);
    expect(
      await open(
        sealing,
        bindings.transcript({ field: 'tr.data', taskId: TASK, runId: 'run-aaaaaaaa', seq: 0 }),
        batch?.events[0]?.data ?? '',
      ),
    ).toBe('{"text":"one"}');
  });

  it('[cli-186] posts the session id the engine reported after the first batch with the batches that follow', async () => {
    const { value, posted } = await sink({ sessionId: null });
    const transcript = createTranscript(value);
    transcript.add([text('before')]);
    await transcript.flush();
    transcript.setSession(SESSION);
    transcript.add([text('after')]);
    await transcript.flush();
    expect(posted.map((batch) => batch.sessionId)).toEqual([null, SESSION]);
  });

  it('[cli-077] keeps what the board did not take for the next upload', async () => {
    let failing = true;
    const { value, posted } = await sink({
      post: (request) => {
        if (failing) return Promise.reject(new Error('down'));
        posted.push(request as unknown as Posted);
        return Promise.resolve(null);
      },
    });
    const transcript = createTranscript(value);
    transcript.add([text('a'), text('b')]);
    await transcript.flush();
    expect(posted).toHaveLength(0);
    failing = false;
    await transcript.flush();
    expect(posted[0]?.events.map((event) => event.seq)).toEqual([0, 1]);
  });

  it('[cli-077] stores at most 20,000 events', async () => {
    const { value, posted } = await sink();
    const transcript = createTranscript(value);
    transcript.add(
      Array.from({ length: TRANSCRIPT_EVENT_LIMIT + 1 }, (_, index) => text(`e${index}`)),
    );
    await transcript.flush();
    const sent = posted.reduce((total, batch) => total + batch.events.length, 0);
    expect(sent).toBe(TRANSCRIPT_EVENT_LIMIT);
    expect(posted.every((batch) => batch.events.length <= 1000)).toBe(true);
  }, 30_000);

  it('[cli-077] stops before the sealed events pass 32 MB and splits what it sends under the body limit', async () => {
    const { value, posted } = await sink();
    const transcript = createTranscript(value);
    transcript.add(Array.from({ length: 40 }, () => text('x'.repeat(1_000_000))));
    await transcript.flush();
    const sent = posted.reduce((total, batch) => total + batch.events.length, 0);
    expect(sent).toBeLessThan(40);
    expect(sent * sealedBytes(1_000_012)).toBeLessThanOrEqual(TRANSCRIPT_BYTE_LIMIT);
    for (const batch of posted) {
      expect(JSON.stringify(batch).length).toBeLessThan(16 * 1024 * 1024);
    }
  }, 60_000);

  it('[cli-117] sends no window while none is known, and the same tokens once more when it becomes known', async () => {
    let known: number | null = null;
    const { value, posted, keys: sealing } = await sink({ windowOf: () => known });
    const transcript = createTranscript(value);
    transcript.setContext({ used: 50_000, model: 'm' });
    await transcript.flush();
    known = 1_000_000;
    await transcript.flush();
    await transcript.flush();
    const bodies = await Promise.all(
      posted
        .flatMap((batch) => batch.events)
        .map(async (event): Promise<unknown> => {
          const binding = bindings.transcript({
            field: 'tr.data',
            taskId: TASK,
            runId: 'run-aaaaaaaa',
            seq: event.seq,
          });
          return JSON.parse(await open(sealing, binding, event.data));
        }),
    );
    expect(bodies).toStrictEqual([
      { used: 50_000, window: null, model: 'm' },
      { used: 50_000, window: 1_000_000, windowReported: true, model: 'm' },
    ]);
  });

  it('[cli-078] sends the latest context of the main agent once, and nothing when the board lacks the feature', async () => {
    const withFeature = await sink({ windowOf: () => 200_000 });
    const transcript = createTranscript(withFeature.value);
    transcript.setContext({ used: 50_000, model: 'stub' });
    transcript.add([text('a')]);
    await transcript.flush();
    await transcript.flush();
    const context = withFeature.posted.flatMap((batch) =>
      batch.events.filter((event) => event.kind === 'context'),
    );
    expect(context).toHaveLength(1);
    expect(
      JSON.parse(
        await open(
          withFeature.keys,
          bindings.transcript({
            field: 'tr.data',
            taskId: TASK,
            runId: 'run-aaaaaaaa',
            seq: context[0]?.seq ?? 0,
          }),
          context[0]?.data ?? '',
        ),
      ),
    ).toEqual({ used: 50_000, window: 200_000, windowReported: true, model: 'stub' });
    expect(transcript.stored()).toBe(1);

    const without = await sink({ reportContext: false });
    const quiet = createTranscript(without.value);
    quiet.setContext({ used: 50_000, model: 'stub' });
    quiet.add([text('a')]);
    await quiet.flush();
    expect(without.posted.flatMap((batch) => batch.events).map((event) => event.kind)).toEqual([
      'text',
    ]);
  });
});

describe('the invocation of claude', () => {
  const run = {
    kind: 'fresh',
    sessionId: SESSION,
    prompt: { text: 'go', noteIds: [], boardNoteIds: [], unreadable: false },
  } as const;
  const base = {
    run,
    model: null,
    effort: null,
    hookCommand: "'rumo' 'internal' 'hook'",
    rules: 'the rules',
    home: '/srv/runner',
  } as const;

  it('[cli-072] a user task runs in auto mode with the settings of the user, the project and the local file', () => {
    const { args } = claudeArguments(base);
    expect(args).toEqual(expect.arrayContaining(['-p', '--permission-mode', USER_PERMISSION_MODE]));
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('auto');
    expect(args).not.toContain('--setting-sources');
    expect(args).toEqual(expect.arrayContaining(['--session-id', SESSION]));
  });

  it('[cli-116] records the directory before every tool and when the turn stops', () => {
    const { args } = claudeArguments(base);
    const settings = JSON.parse(args[args.indexOf('--settings') + 1] ?? '') as {
      hooks: Record<string, { hooks: { type: string; command: string }[] }[]>;
    };
    expect(Object.keys(settings.hooks).sort()).toEqual(['PreToolUse', 'Stop']);
    for (const event of ['PreToolUse', 'Stop']) {
      expect(settings.hooks[event]?.[0]?.hooks).toEqual([
        { type: 'command', command: base.hookCommand },
      ]);
    }
  });

  it('[cli-072] an agent task runs in dontAsk mode with user settings only and its allow and deny lists', () => {
    const { args, agentsFile } = claudeArguments({
      ...base,
      agent: {
        name: 'reviewer',
        definition: {
          description: 'reviews',
          prompt: 'be careful',
          tools: ['Bash', 'Read', 'mcp__x__y'],
          allowedTools: ['Bash(git diff:*)', 'Bash(~/bin/tool:*)'],
          disallowedTools: ['Bash(rm:*)'],
        },
      },
      agentsPath: '/run/agents.json',
    });
    expect(args[args.indexOf('--permission-mode') + 1]).toBe(AGENT_PERMISSION_MODE);
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('user');
    expect(args).toContain('--tools=Bash,Read');
    expect(
      args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--allowedTools') + 3),
    ).toEqual(['Bash(git diff:*)', 'Bash(/srv/runner/bin/tool:*)']);
    expect(args[args.indexOf('--disallowedTools') + 1]).toBe('Bash(rm:*)');
    expect(JSON.parse(agentsFile?.content ?? '{}')).toMatchObject({
      reviewer: {
        description: 'reviews',
        prompt: 'be careful',
        tools: ['Bash', 'Read', 'mcp__x__y'],
      },
    });
    expect(expandRule('Read(~/x)', '/srv/runner')).toBe('Read(~/x)');
  });

  it('[cli-072] a tool rule that would read as an option refuses the run', () => {
    expect(() =>
      claudeArguments({
        ...base,
        agent: {
          name: 'a',
          definition: { description: 'd', tools: ['Bash'], allowedTools: ['--dangerous'] },
        },
        agentsPath: '/run/agents.json',
      }),
    ).toThrow(/read as an option/);
  });

  it('[cli-096] passes the given rules to claude, on a resume too', () => {
    const rules = boardRules({
      id: 'taskAAAA',
      autoDone: false,
      restricted: false,
      startsFollowUps: false,
    });
    for (const next of [run, { ...run, kind: 'resume' } as const]) {
      const { args } = claudeArguments({ ...base, run: next, rules });
      expect(args[args.indexOf('--append-system-prompt') + 1]).toBe(rules);
    }
  });

  it('[cli-071] never puts the prompt on the command line and always carries the hook', () => {
    const { args } = claudeArguments(base);
    expect(args).toEqual(expect.arrayContaining(['--input-format', 'stream-json']));
    const settings = JSON.parse(args[args.indexOf('--settings') + 1] ?? '{}');
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toBe(base.hookCommand);
  });

  it('[cli-076] a fork resumes the parent session into a copy with its own id', () => {
    const { args } = claudeArguments({
      ...base,
      run: { kind: 'fork', sessionId: SESSION, fromSessionId: OTHER_SESSION, parent: 'parentAA' },
    });
    expect(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 5)).toEqual([
      '--resume',
      OTHER_SESSION,
      '--fork-session',
      '--session-id',
      SESSION,
    ]);
  });
});

describe('the board rules', () => {
  const rules = (autoDone: boolean, restricted: boolean, startsFollowUps = false): string =>
    boardRules({ id: 'taskAAAA', autoDone, restricted, startsFollowUps });

  it('[cli-121] with the switch off the follow-ups are proposals named with the Backlog link', () => {
    const text = rules(false, false);
    expect(text).toContain('follow-ups of this task are proposals');
    expect(text).toContain("waits in Backlog for the user's Start");
    expect(text).toContain('do not do the work of a proposal in this task unless your prompt asks');
    expect(text).toContain('list each proposal with the Backlog link');
    expect(text).not.toContain('start by themselves');
  });

  it('[cli-121] with the switch on the follow-ups start by themselves and are chained', () => {
    const text = rules(false, false, true);
    expect(text).toContain('follow-ups of this task start by themselves');
    expect(text).toContain('--waits-for <id>');
    expect(text).toContain('do not do their work in this task');
    expect(text).toContain('list each follow-up with its link');
    expect(text).not.toContain('are proposals');
  });

  it('[cli-096] every run gets the id in its commands, the suggested reply and the question file shape', () => {
    for (const text of [rules(false, false), rules(true, true)]) {
      expect(text).toContain('rumo task taskAAAA');
      expect(text).toContain('rumo comment taskAAAA "<text>"');
      expect(text).toContain('rumo ask taskAAAA --file /tmp/rumo-taskAAAA-questions.json');
      expect(text).toContain('--parent taskAAAA');
      expect(text).toContain(`${SUGGESTED_REPLY_OPEN} and ${SUGGESTED_REPLY_CLOSE}`);
      expect(text).toContain(QUESTION_FILE_SHAPE);
      expect(text).toContain(QUESTION_LIMITS);
      expect(text).toContain('background agent');
    }
  });

  it('[cli-096] the finish line follows auto-done', () => {
    expect(rules(false, false)).toContain('do not move it yourself');
    expect(rules(false, false)).not.toContain('rumo move taskAAAA done');
    expect(rules(true, false)).toContain('rumo move taskAAAA done');
    expect(rules(true, false)).toContain('rumo move taskAAAA needs-me');
  });

  it('[cli-096] a user run works alone, opens the PR and reports it, and may watch commands', () => {
    const text = rules(false, false);
    expect(text).toContain('Work on your own');
    expect(text).toContain('gh pr create');
    expect(text).toContain('rumo pr taskAAAA <url>');
    expect(text).toContain('--stream');
    expect(text).not.toContain('fixed list of commands');
  });

  it('[cli-096] an agent run gets the reduced watch rule and the fixed-commands rule only', () => {
    const text = rules(false, true);
    expect(text).toContain('rumo watch taskAAAA --ci <pr-url>');
    expect(text).toContain('fixed list of commands');
    expect(text).not.toContain('Work on your own');
    expect(text).not.toContain('gh pr create');
    expect(text).not.toContain('--stream');
  });
});

describe('the run plan', () => {
  const task = (wire: Record<string, unknown>): OpenTask =>
    ({ id: TASK, wire: { id: TASK, next: 'fresh', sessionId: null, ...wire } }) as OpenTask;

  function store(recorded: [string, string][]) {
    const dir = tmpDir();
    const sessions = createSessionStore(dir);
    for (const [id, session] of recorded) sessions.record(id, session);
    return sessions;
  }

  it('[cli-076] resumes only a session this machine recorded for the task', () => {
    const wire = { next: 'resume', sessionId: SESSION };
    const own = planRun({
      task: task(wire),
      input: 'go',
      notes: [],
      sessions: store([[TASK, SESSION]]),
    });
    expect(own).toEqual({
      kind: 'resume',
      sessionId: SESSION,
      prompt: { text: CONTINUE_PROMPT, noteIds: [], boardNoteIds: [], unreadable: false },
    });
    const foreign = planRun({ task: task(wire), input: 'go', notes: [], sessions: store([]) });
    expect(foreign).toMatchObject({ kind: 'blocked' });
    const swapped = planRun({
      task: task(wire),
      input: 'go',
      notes: [],
      sessions: store([['taskBBBB', SESSION]]),
    });
    expect(swapped).toMatchObject({ kind: 'blocked' });
  });

  it('[cli-076] a fork needs the session of its parent on this machine', () => {
    const wire = { forkOf: 'parentAA' };
    const sessions = store([['parentAA', SESSION]]);
    const forked = planRun({
      task: task(wire),
      input: 'go',
      notes: [],
      sessions,
      parent: { id: 'parentAA', sessionId: SESSION },
      newSessionId: () => OTHER_SESSION,
    });
    expect(forked).toEqual({
      kind: 'fork',
      sessionId: OTHER_SESSION,
      fromSessionId: SESSION,
      parent: 'parentAA',
    });
    for (const parent of [
      undefined,
      { id: 'another', sessionId: SESSION },
      { id: 'parentAA', sessionId: null },
      { id: 'parentAA', sessionId: OTHER_SESSION },
    ]) {
      expect(planRun({ task: task(wire), input: 'go', notes: [], sessions, parent })).toMatchObject(
        {
          kind: 'blocked',
        },
      );
    }
  });

  it('[cli-166] a fork whose parent runs on another engine is blocked naming both engines', () => {
    const sessions = store([['parentAA', SESSION]]);
    const plan = (engine: string | null | undefined, parentEngine: string | null | undefined) =>
      planRun({
        task: task({ forkOf: 'parentAA', engine }),
        input: 'go',
        notes: [],
        sessions,
        parent: { id: 'parentAA', sessionId: SESSION, engine: parentEngine },
        newSessionId: () => OTHER_SESSION,
      });
    expect(plan('codex', null)).toEqual({
      kind: 'blocked',
      reason: expect.stringContaining(
        'which runs on claude while this task runs on codex, and a session never moves to another engine',
      ),
    });
    expect(plan(null, 'claude:kimi')).toMatchObject({ kind: 'blocked' });
    expect(plan('claude', null)).toMatchObject({ kind: 'fork' });
    expect(plan(undefined, undefined)).toMatchObject({ kind: 'fork' });
  });

  it('[cli-076] a fresh run gets a new session id', () => {
    expect(
      planRun({
        task: task({}),
        input: 'go',
        notes: [],
        sessions: store([]),
        newSessionId: () => SESSION,
      }),
    ).toEqual({
      kind: 'fresh',
      sessionId: SESSION,
      prompt: { text: 'go', noteIds: [], boardNoteIds: [], unreadable: false },
    });
  });

  it('[cli-076] a note the prompt would hand over that cannot be read blocks the run', () => {
    for (const next of ['resume', 'fresh']) {
      expect(
        planRun({
          task: task({ next, sessionId: next === 'resume' ? SESSION : null }),
          input: 'go',
          notes: [note('user', null, true)],
          sessions: store([[TASK, SESSION]]),
        }),
      ).toMatchObject({ kind: 'blocked' });
    }
  });
});

describe('the limits of a run', () => {
  const minute = 60_000;
  const input = { now: 0, startedAt: 0, lastActive: null, inactivityMinutes: 15, maxRunHours: 6 };

  it('[cli-073] a run is stopped after the inactivity limit and after the maximum hours', () => {
    expect(limitReached({ ...input, now: 14 * minute })).toBeNull();
    expect(limitReached({ ...input, now: 16 * minute })).toMatch(/no tool call for 15 minutes/);
    expect(limitReached({ ...input, now: 16 * minute, lastActive: 15 * minute })).toBeNull();
    expect(
      limitReached({ ...input, now: 6 * 60 * minute + 1, lastActive: 6 * 60 * minute }),
    ).toMatch(/after 6 hours/);
  });
});

describe('the title rules', () => {
  const document = JSON.stringify({
    version: 1,
    rules: [
      { pattern: 'nomatch', icon: '1' },
      { pattern: '', icon: 'empty' },
      {
        pattern: 'REVIEW (\\S+)',
        flags: 'i',
        title: 'name the PR',
        icon: '🔍',
        labels: ['review'],
      },
      { pattern: '(', icon: 'x' },
    ],
  });

  it('[cli-079] picks the first rule whose pattern matches and skips a broken pattern', () => {
    const rules = parseTitleRules(document);
    expect(matchTitleRule(rules, 'please review https://x/1')?.icon).toBe('🔍');
    expect(matchTitleRule(rules, 'nothing here')).toBeUndefined();
    expect(parseTitleRules('not json')).toEqual([]);
  });

  it('[cli-079] the small model may read only pull requests and issues and answers one line of 1 to 100 characters', () => {
    const args = titleArguments();
    expect(
      args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--permission-mode')),
    ).toEqual(['Bash(gh pr view:*)', 'Bash(gh issue view:*)']);
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(titleQuestion('name it', 'the prompt')).toContain('gh pr view');
    expect(checkTitle('  A title  ', 'other')).toEqual({ title: 'A title' });
    expect(checkTitle('', 'x')).toMatchObject({ problem: expect.any(String) });
    expect(checkTitle('two\nlines', 'x')).toMatchObject({ problem: expect.any(String) });
    expect(checkTitle('x'.repeat(101), 'x')).toMatchObject({ problem: expect.any(String) });
    expect(checkTitle('x'.repeat(100), 'y')).toEqual({ title: 'x'.repeat(100) });
    expect(checkTitle('same', 'same')).toMatchObject({ problem: expect.any(String) });
  });

  it('[cli-079] a matching rule sets icon, labels and the written title, which only replaces the title it saw', async () => {
    const { stub, cli } = await rig();
    await stub.setTitleRules(1, document);
    const prompt = 'review https://github.com/acme/widgets/pull/9';
    const wire = await stub.addTask({ id: TASK, status: 'running', input: prompt, title: prompt });
    stub.patch(TASK, { run: 'runAAAAAAAAAAAAAA' });
    const ctx = buildContext(cli.test.rt, {});
    const { openSession } = await import('../src/transport/session.js');
    const { openTask } = await import('../src/commands/tasks/open.js');
    const s = await openSession({ rt: ctx.rt, dirs: ctx.dirs, dryRun: false });
    const opened = await openTask(s.keys, stub.tasks.get(TASK) ?? wire);
    const log: string[] = [];
    await autoTitle({
      s,
      task: opened,
      cwd: '/tmp',
      write: ({ instruction }) => Promise.resolve({ title: `Written from: ${instruction}` }),
      log: (line) => log.push(line),
    });
    const [icon, labels, title] = stub.titleChanges;
    expect(await stub.open(bindings.icon({ task: TASK }), String(icon?.icon))).toBe('🔍');
    expect(
      JSON.parse(await stub.open(bindings.labels({ task: TASK }), String(labels?.labels))),
    ).toEqual(['review']);
    expect(await stub.open(bindings.title({ task: TASK }), String(title?.title))).toBe(
      'Written from: name the PR',
    );
    expect(title?.expectTitle).toBe(wire.title);
    expect(log).toContain('title set');
  });

  it('[cli-079] leaves a task alone whose title was set by hand, and one a failed writer gave no title', async () => {
    const { stub, cli } = await rig();
    await stub.setTitleRules(1, document);
    const prompt = 'review https://github.com/acme/widgets/pull/9';
    await stub.addTask({ id: TASK, status: 'running', input: prompt, title: 'my own title' });
    await stub.addTask({ id: 'taskBBBB', status: 'running', input: prompt, title: prompt });
    stub.patch(TASK, { run: 'runAAAAAAAAAAAAAA' });
    stub.patch('taskBBBB', { run: 'runBBBBBBBBBBBBBB' });
    const ctx = buildContext(cli.test.rt, {});
    const { openSession } = await import('../src/transport/session.js');
    const { openTask } = await import('../src/commands/tasks/open.js');
    const s = await openSession({ rt: ctx.rt, dirs: ctx.dirs, dryRun: false });
    const log: string[] = [];
    const write = () => Promise.resolve({ problem: 'no answer' });
    const hand = await openTask(s.keys, stub.tasks.get(TASK)!);
    await autoTitle({ s, task: hand, cwd: '/tmp', write, log: (line) => log.push(line) });
    expect(stub.titleChanges).toHaveLength(0);
    const failing = await openTask(s.keys, stub.tasks.get('taskBBBB')!);
    await autoTitle({ s, task: failing, cwd: '/tmp', write, log: (line) => log.push(line) });
    expect(stub.titleChanges.filter((change) => change.title !== undefined)).toHaveLength(0);
    expect(log).toContain('title not written: no answer');
  });

  it('[cli-144] an aborted signal ends the command that writes the title', async () => {
    const abort = new AbortController();
    const sleeping = (signal?: AbortSignal) =>
      execFileText(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], {
        timeoutMs: 30_000,
        maxBytes: 1024,
        ...(signal === undefined ? {} : { signal }),
      });
    const command = sleeping(abort.signal);
    const writer = smallModelTitleWriter((_file, _args, options) => sleeping(options.signal));
    const written = writer({ instruction: 'name it', prompt: 'p', cwd: '/', signal: abort.signal });
    abort.abort();
    await expect(command).rejects.toMatchObject({ name: 'AbortError' });
    expect(await written).toHaveProperty('problem');
  });
});

describe('the usage the agent reports', () => {
  const event = (info: unknown) => ({ type: 'rate_limit_event', rate_limit_info: info });

  it('[cli-068] reads both windows of a rate limit event and ignores other shapes', () => {
    const reset = Math.floor(Date.now() / 1000) + 3600;
    const reading = rateLimitIn(
      event({
        unifiedWindows: {
          five_hour: { utilization: 0.4, resetsAt: reset },
          seven_day: { utilization: 0.1, resetsAt: reset },
        },
      }),
    );
    expect(reading?.fiveHour?.utilization).toBe(0.4);
    expect(reading?.sevenDay?.resetsAt.getTime()).toBe(reset * 1000);
    expect(
      rateLimitIn(event({ rateLimitType: 'five_hour', status: 'rejected', resetsAt: reset }))
        ?.fiveHour?.utilization,
    ).toBe(1);
    expect(rateLimitIn(event({ nothing: true }))).toBeUndefined();
    expect(rateLimitIn({ type: 'assistant' })).toBeUndefined();
    expect(sameReading(reading ?? {}, reading ?? {})).toBe(true);
  });

  it('[cli-068] writes the windows to usage.json where the tick reads them and keeps the others', () => {
    const state = tmpDir();
    const store = fileUsageStore(path.join(state, 'usage.json'));
    const reset = new Date(Date.now() + 3_600_000);
    store.record({ fiveHour: { utilization: 0.5, resetsAt: reset } }, new Date());
    store.record({ sevenDay: { utilization: 0.2, resetsAt: reset } }, new Date());
    const stored = store.read();
    expect(stored.fiveHour?.utilization).toBe(0.5);
    expect(stored.sevenDay?.utilization).toBe(0.2);
    expect(readFileSync(path.join(state, 'usage.json'), 'utf8')).toContain('fiveHour');
  });
});

describe('worktree locks', () => {
  function repository() {
    const root = mkdtempSync(path.join(os.tmpdir(), 'board-wt-'));
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@t',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@t',
        },
      });
    const main = path.join(root, 'main');
    mkdirSync(main);
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'commit', '-q', '--allow-empty', '-m', 'first');
    const linked = path.join(root, 'linked');
    git(main, 'worktree', 'add', '-q', '-b', 'topic', linked);
    return { main, linked: readlinked(linked), git };
  }
  const readlinked = (dir: string): string =>
    execFileSync('realpath', [dir], { encoding: 'utf8' }).trim();

  it('[cli-081] locks a linked worktree with the task as reason and unlocks it when asked', async () => {
    const { main, linked, git } = repository();
    const locks = createWorktreeLocks(tmpDir(), execFileText);
    expect(await locks.hold(TASK, main)).toBeUndefined();
    expect(await locks.hold(TASK, linked)).toMatch(/locked the worktree/);
    expect(git(main, 'worktree', 'list', '--porcelain')).toContain(`locked ${lockReason(TASK)}`);
    expect(await locks.hold(TASK, linked)).toBeUndefined();
    expect(locks.tasks()).toEqual([TASK]);
    expect(await locks.release(TASK, linked)).toEqual([]);
    expect(await locks.release(TASK)).toEqual([expect.stringMatching(/unlocked the worktree/)]);
    expect(git(main, 'worktree', 'list', '--porcelain')).not.toContain('locked');
    expect(locks.tasks()).toEqual([]);
  });

  it('[cli-081] leaves a worktree somebody else locked as it is', async () => {
    const { linked, git, main } = repository();
    git(main, 'worktree', 'lock', '--reason', 'mine', linked);
    const locks = createWorktreeLocks(tmpDir(), execFileText);
    expect(await locks.hold(TASK, linked)).toMatch(/locked already/);
    expect(locks.tasks()).toEqual([]);
  });
});

describe('the directory a session ended in', () => {
  const SESSION_B = '44444444-4444-4444-8444-444444444444';

  it('[cli-115] is kept per task and session, and read back only for that session', () => {
    const store = createEndedInStore(tmpDir());
    expect(store.read(TASK, SESSION)).toBeNull();
    store.record(TASK, SESSION, '/work/tree');
    expect(store.read(TASK, SESSION.toUpperCase())).toBe('/work/tree');
    expect(store.read(TASK, SESSION_B)).toBeNull();
    expect(store.read('taskBBBB', SESSION)).toBeNull();
    store.record(TASK, SESSION_B, '/other');
    expect(store.read(TASK, SESSION)).toBeNull();
    expect(store.read(TASK, SESSION_B)).toBe('/other');
  });

  it('[cli-115] refuses a relative directory and an unreadable file', () => {
    const dir = tmpDir();
    const store = createEndedInStore(dir);
    expect(() => {
      store.record(TASK, SESSION, 'relative');
    }).toThrow();
    mkdirSync(path.join(dir, 'session-dirs'));
    writeFileSync(path.join(dir, 'session-dirs', `${TASK}.json`), 'nonsense');
    expect(store.read(TASK, SESSION)).toBeNull();
  });

  describe('listedCover', () => {
    const real = (target: string): string | null =>
      ({
        '/repo': '/repo',
        '/repo/wt': '/repo/wt',
        '/repo-sibling': '/repo-sibling',
        '/repo/link': '/elsewhere',
        '/..odd': '/..odd',
        '/repo/..odd': '/repo/..odd',
      })[target] ?? null;

    it('[cli-115] accepts a listed directory and anything under it', () => {
      expect(listedCover('/repo', ['/repo'], real)).toBe(true);
      expect(listedCover('/repo/wt', ['/repo'], real)).toBe(true);
      expect(listedCover('/repo/..odd', ['/repo'], real)).toBe(true);
      expect(listedCover('/repo-sibling', ['/other', '/repo-sibling'], real)).toBe(true);
    });

    it('[cli-115] rejects a sibling, a symlink out, a missing directory and an unlisted one', () => {
      expect(listedCover('/repo-sibling', ['/repo'], real)).toBe(false);
      expect(listedCover('/repo/link', ['/repo'], real)).toBe(false);
      expect(listedCover('/repo/gone', ['/repo'], real)).toBe(false);
      expect(listedCover('/repo', [], real)).toBe(false);
      expect(listedCover('/repo', ['/missing'], real)).toBe(false);
    });
  });
});

describe('the PreToolUse hook', () => {
  async function hookContext(env: Record<string, string> = {}, stdin = '{}') {
    const { cli, stub } = await rig({ env, stdin });
    const ctx = buildContext(cli.test.rt, {});
    return { ctx, cli, stub };
  }

  it('[cli-080] reads the working directory of the agent from its input', () => {
    expect(parseHookInput('{"cwd":"/work/tree"}')).toEqual({ cwd: '/work/tree' });
    expect(parseHookInput('{"cwd":"relative"}')).toEqual({ cwd: null });
    expect(parseHookInput('nonsense')).toEqual({ cwd: null });
  });

  it('[cli-080] touches the liveness of the task and records where the agent is', async () => {
    const { ctx } = await hookContext({}, JSON.stringify({ cwd: '/work/tree' }));
    mkdirSync(ctx.dirs.run, { recursive: true });
    await runHook(ctx, [ctx.dirs.run, TASK]);
    const records = createRunRecords(ctx.dirs.run);
    expect(records.lastActive(TASK)).not.toBeNull();
    expect(records.lastCwd(TASK)).toBe('/work/tree');
  });

  it('[cli-080] ignores a call that names another task or run directory inside a run, and never fails', async () => {
    const { ctx, cli } = await hookContext({ RUMO_TASK: 'taskBBBB' });
    mkdirSync(ctx.dirs.run, { recursive: true });
    await runHook(ctx, [ctx.dirs.run, TASK]);
    expect(createRunRecords(ctx.dirs.run).lastActive(TASK)).toBeNull();
    await runHook(ctx, []);
    await runHook(ctx, ['relative', TASK]);
    expect(cli.stderr()).toContain('rumo internal hook');
  });

  it('[cli-080] is a command that exits 0 even when its arguments are wrong', async () => {
    const { cli } = await rig({ stdin: '' });
    expect(await cli.run('internal', 'hook', '--unknown', 'x')).toBe(0);
    expect(await cli.run('internal', 'hook')).toBe(0);
  });
});

describe('the park plan of a run with open watches', () => {
  const NOW = new Date('2026-12-22T10:00:00Z');
  const def = (name: string, deadlineMs: number, kind: 'timer' | 'ci' = 'timer'): WatchDef => ({
    id: `id-${name}`,
    name,
    task: 'taskAAAA',
    createdAt: NOW.toISOString(),
    deadline: new Date(NOW.getTime() + deadlineMs).toISOString(),
    everyMs: 30_000,
    source:
      kind === 'timer'
        ? { kind: 'timer' }
        : {
            kind: 'ci',
            pr: '1',
            required: false,
            head: 'abc',
            headSince: NOW.toISOString(),
            cwd: '/x',
          },
  });

  it('[cli-112] wakes at the earliest deadline plus the grace and lists every watch in order', () => {
    const late = def('late', 30 * 60_000);
    const soon = def('soon', 10 * 60_000);
    const plan = parkPlan([late, soon], NOW);
    expect(plan.wakeAt.getTime()).toBe(NOW.getTime() + 10 * 60_000 + PARK_GRACE_MS);
    expect(plan.text).toBe(
      `Waiting for watches: "late" (until ${localTime(new Date(late.deadline))}), "soon" (until ${localTime(new Date(soon.deadline))}).`,
    );
  });

  it('[cli-112] waits at least a minute and at most just under seven days', () => {
    expect(parkPlan([def('past', -10 * 60_000)], NOW).wakeAt.getTime()).toBe(
      NOW.getTime() + MIN_PARK_MS,
    );
    expect(parkPlan([def('far', 30 * 86_400_000)], NOW).wakeAt.getTime()).toBe(
      NOW.getTime() + MAX_PARK_MS,
    );
  });

  it('[cli-112] checks only when some watch is not a timer', () => {
    expect(parkPlan([def('a', 60_000), def('b', 60_000)], NOW).check).toBe(false);
    expect(parkPlan([def('a', 60_000), def('ci', 60_000, 'ci')], NOW).check).toBe(true);
  });

  it('[cli-112] with no watch left, only an undelivered event, waits the minimum for an event', () => {
    const plan = parkPlan([], NOW);
    expect(plan.text).toBe('Waiting for a watch event.');
    expect(plan.wakeAt.getTime()).toBe(NOW.getTime() + MIN_PARK_MS);
    expect(plan.check).toBe(false);
  });
});
