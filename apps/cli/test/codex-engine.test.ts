import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { agentProblem, type AgentDefinition } from '../src/agents/definition.ts';
import type { EngineEvent, EngineRunInput } from '../src/worker/engines/engine.ts';
import { answerServerRequest } from '../src/worker/engines/codex/approvals.ts';
import { codexFailureReason } from '../src/worker/engines/codex/failure.ts';
import { probeCodex, probeRange } from '../src/worker/engines/codex/probe.ts';
import type { ServerRequest } from '../src/worker/engines/codex/protocol/ServerRequest.ts';
import { METHOD_NOT_FOUND, RpcError } from '../src/worker/engines/codex/rpc.ts';
import {
  codexSandboxFor,
  threadParameters,
  type CodexModel,
  turnParameters,
  unlistedEffort,
} from '../src/worker/engines/codex/thread-config.ts';
import { createCodexTranslator } from '../src/worker/engines/codex/translate.ts';
import { gitCommonDir, writableRootsFor } from '../src/worker/engines/codex/writable-roots.ts';
import { runEngineValue } from '../src/worker/engines/registry.ts';
import {
  agentMessage,
  commandCompleted,
  commandStarted,
  fileChange,
  item,
  notification,
} from './support/codex-notifications.ts';
import { tmpDir } from './support/files.ts';

const translate = (method: string, params: Record<string, unknown>): EngineEvent[] =>
  createCodexTranslator()(notification(method, params));

const started = (fields: Record<string, unknown>) =>
  translate('item/started', { threadId: 't', turnId: 'u', item: fields });
const completed = (fields: Record<string, unknown>) =>
  translate('item/completed', { threadId: 't', turnId: 'u', item: fields });

describe('the Codex translator', () => {
  it('[cli-172] a shell command is a Bash tool use with its id cleaned for the contract, then its result', () => {
    expect(started(commandStarted('call/1:x', 'ls -la'))).toEqual([
      {
        kind: 'drafts',
        drafts: [
          {
            kind: 'tool_use',
            parent: null,
            data: { id: 'call_1_x', name: 'Bash', input: { command: 'ls -la', cwd: '/work' } },
          },
        ],
      },
    ]);
    expect(completed(commandCompleted('call/1:x', 'ls -la', 'a\nb'))).toEqual([
      {
        kind: 'drafts',
        drafts: [
          {
            kind: 'tool_result',
            parent: null,
            data: { toolUseId: 'call_1_x', isError: false, size: 3 },
            output: 'a\nb',
          },
        ],
      },
    ]);
  });

  it.each([
    ['a non-zero exit', commandCompleted('c', 'false', 'bad', 1), true, 'bad'],
    ['a failed command', commandCompleted('c', 'x', '', 0, 'failed'), true, ''],
    [
      'a declined command with no output',
      { ...commandCompleted('c', 'rm x', '', 0, 'declined'), aggregatedOutput: null },
      true,
      'declined',
    ],
  ])('[cli-172] %s ends the tool result as an error', (_, fields, isError, output) => {
    const [event] = completed(fields);
    expect(event).toMatchObject({
      kind: 'drafts',
      drafts: [{ kind: 'tool_result', data: { isError }, output }],
    });
  });

  it('[cli-172] a file change is an Edit tool use listing each path and kind, and its result lists them again', () => {
    expect(started(fileChange('f1', 'inProgress'))).toMatchObject([
      {
        drafts: [
          {
            kind: 'tool_use',
            data: {
              id: 'f1',
              name: 'Edit',
              input: {
                changes: [
                  { path: 'src/a.ts', kind: 'update' },
                  { path: 'src/b.ts', kind: 'add' },
                ],
              },
            },
          },
        ],
      },
    ]);
    expect(completed(fileChange('f1', 'completed'))).toMatchObject([
      {
        drafts: [
          {
            kind: 'tool_result',
            data: { toolUseId: 'f1', isError: false },
            output: 'update src/a.ts\nadd src/b.ts',
          },
        ],
      },
    ]);
    expect(completed(fileChange('f1', 'declined'))).toMatchObject([
      { drafts: [{ data: { isError: true } }] },
    ]);
  });

  it('[cli-172] an MCP call is named mcp__<server>__<tool> and its result is the text of its content or its error', () => {
    const call = {
      type: 'mcpToolCall',
      id: 'm1',
      server: 'docs',
      tool: 'search',
      status: 'completed',
      arguments: { q: 'x' },
      result: { content: [{ type: 'text', text: 'found' }, { type: 'image' }] },
      error: null,
    };
    expect(started(call)).toMatchObject([
      { drafts: [{ data: { name: 'mcp__docs__search', input: { q: 'x' } } }] },
    ]);
    expect(completed(call)).toMatchObject([
      { drafts: [{ data: { isError: false }, output: 'found' }] },
    ]);
    expect(
      completed({ ...call, status: 'failed', result: null, error: { message: 'no access' } }),
    ).toMatchObject([{ drafts: [{ data: { isError: true }, output: 'no access' }] }]);
  });

  it('[cli-172] an agent message is a text draft and a reasoning item is thinking from its summary, or its content when it has none', () => {
    expect(completed(agentMessage('a1', 'hello'))).toEqual([
      { kind: 'drafts', drafts: [{ kind: 'text', parent: null, data: { text: 'hello' } }] },
    ]);
    expect(
      completed({ type: 'reasoning', id: 'r1', summary: ['plan', 'act'], content: ['raw'] }),
    ).toMatchObject([{ drafts: [{ kind: 'thinking', data: { text: 'plan\nact' } }] }]);
    expect(completed({ type: 'reasoning', id: 'r1', summary: [], content: ['raw'] })).toMatchObject(
      [{ drafts: [{ data: { text: 'raw' } }] }],
    );
    expect(completed({ type: 'reasoning', id: 'r1', summary: [], content: [] })).toEqual([]);
  });

  it('[cli-172] a tool id longer than the contract allows is cut to 256 characters', () => {
    const [event] = started(commandStarted('x'.repeat(300), 'ls'));
    expect(event).toMatchObject({ drafts: [{ data: { id: 'x'.repeat(256) } }] });
  });

  it.each([
    ['a web search item', { type: 'webSearch', id: 'w1', query: 'x' }],
    ['a plan item', { type: 'plan', id: 'p1', text: 'x' }],
  ])('[cli-172] %s gives no events', (_, fields) => {
    expect(started(fields)).toEqual([]);
    expect(completed(fields)).toEqual([]);
  });

  it('[cli-172] an error notification is a diagnostic only', () => {
    expect(
      translate('error', {
        error: { message: 'boom', codexErrorInfo: null },
        willRetry: true,
        threadId: 't',
        turnId: 'u',
      }),
    ).toEqual([{ kind: 'diagnostic', line: 'boom' }]);
  });

  it('[cli-172] a notification it does not know gives no events', () => {
    expect(translate('thread/started', { thread: {} })).toEqual([]);
  });

  describe('usage and context', () => {
    const breakdown = (inputTokens: number, outputTokens: number) => ({
      totalTokens: inputTokens + outputTokens,
      inputTokens,
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      outputTokens,
      reasoningOutputTokens: 0,
    });
    const tokens = (modelContextWindow: number | null, last = breakdown(900, 100)) => ({
      threadId: 't',
      turnId: 'u',
      tokenUsage: { total: breakdown(5000, 500), last, modelContextWindow },
    });
    const onModel = (model: string | null, params: Record<string, unknown>) =>
      createCodexTranslator(() => model)(notification('thread/tokenUsage/updated', params));
    const limits = (primary: unknown, secondary: unknown = null) => ({
      rateLimits: { limitId: null, primary, secondary, credits: null, planType: null },
    });
    const limitWindow = (
      usedPercent: number,
      windowDurationMins: number | null,
      resetsAt = 1_800_000_000,
    ) => ({
      usedPercent,
      windowDurationMins,
      resetsAt,
    });

    it('[cli-220] a token reading records the model window first and then the context of the last request', () => {
      expect(onModel('gpt-fake', tokens(400_000))).toEqual([
        { kind: 'windows', windows: new Map([['gpt-fake', 400_000]]), model: 'gpt-fake' },
        { kind: 'context', reading: { used: 1000, model: 'gpt-fake' } },
      ]);
    });

    it('[cli-220] a token reading without a window gives only the context, and one with no model or no tokens gives no window or no context', () => {
      expect(onModel('gpt-fake', tokens(null))).toEqual([
        { kind: 'context', reading: { used: 1000, model: 'gpt-fake' } },
      ]);
      expect(onModel(null, tokens(400_000))).toEqual([
        { kind: 'context', reading: { used: 1000, model: null } },
      ]);
      expect(onModel('gpt-fake', tokens(400_000, breakdown(0, 0)))).toEqual([
        { kind: 'windows', windows: new Map([['gpt-fake', 400_000]]), model: 'gpt-fake' },
      ]);
    });

    it('[cli-220] the windows of 300 and 10080 minutes are the 5-hour and 7-day readings, with the reset read in seconds', () => {
      expect(
        translate(
          'account/rateLimits/updated',
          limits(limitWindow(42.5, 300, 1_800_000_000), limitWindow(10, 10080, 1_800_600_000)),
        ),
      ).toEqual([
        {
          kind: 'usage',
          reading: {
            fiveHour: { utilization: 0.425, resetsAt: new Date(1_800_000_000_000) },
            sevenDay: { utilization: 0.1, resetsAt: new Date(1_800_600_000_000) },
          },
        },
      ]);
    });

    it.each([
      ['an unknown duration', limits(limitWindow(50, 60))],
      ['no duration', limits(limitWindow(50, null))],
      ['no reset', limits({ usedPercent: 50, windowDurationMins: 300, resetsAt: null })],
      ['no window at all', limits(null)],
    ])('[cli-220] %s gives no usage event', (_, params) => {
      expect(translate('account/rateLimits/updated', params)).toEqual([]);
    });

    it('[cli-220] an unknown window beside a known one leaves only the known one', () => {
      const [event] = translate(
        'account/rateLimits/updated',
        limits(limitWindow(50, 60), limitWindow(20, 300)),
      );
      expect(event).toMatchObject({ kind: 'usage', reading: { fiveHour: { utilization: 0.2 } } });
      expect(Object.keys((event as { reading: object }).reading)).toEqual(['fiveHour']);
    });
  });

  describe('the end of a turn', () => {
    const turnOf = (status: string, error: Record<string, unknown> | null) => ({
      threadId: 't',
      turn: { id: 'u', status, error, items: [] },
    });

    it('[cli-172] a completed turn puts the result draft before the end, with the last agent message as the reply', () => {
      const run = createCodexTranslator();
      run(notification('item/completed', { item: item(agentMessage('a1', 'first')) }));
      run(notification('item/completed', { item: item(agentMessage('a2', 'the answer')) }));
      expect(run(notification('turn/completed', turnOf('completed', null)))).toEqual([
        {
          kind: 'drafts',
          drafts: [
            {
              kind: 'result',
              parent: null,
              data: { text: 'the answer', isError: false, subtype: 'completed' },
            },
          ],
        },
        { kind: 'turn-ended', text: 'the answer', isError: false },
      ]);
      expect(run(notification('turn/completed', turnOf('completed', null)))[1]).toEqual({
        kind: 'turn-ended',
        text: '',
        isError: false,
      });
    });

    it.each([
      ['a named kind', 'unauthorized', 'unauthorized: token expired'],
      [
        'the key of an object kind',
        { httpConnectionFailed: { httpStatusCode: 502 } },
        'httpConnectionFailed: token expired',
      ],
      ['no kind', null, 'token expired'],
    ])('[cli-172] a failed turn ends in an error whose text has %s', (_, info, text) => {
      const events = createCodexTranslator()(
        notification(
          'turn/completed',
          turnOf('failed', { message: 'token expired', codexErrorInfo: info }),
        ),
      );
      expect(events[1]).toEqual({ kind: 'turn-ended', text, isError: true });
      expect(events[0]).toMatchObject({ drafts: [{ data: { isError: true, subtype: 'failed' } }] });
    });

    it('[cli-172] an interrupted turn ends in an error with the error message, or "interrupted"', () => {
      const run = createCodexTranslator();
      expect(
        run(
          notification(
            'turn/completed',
            turnOf('interrupted', { message: 'stopped by user', codexErrorInfo: null }),
          ),
        )[1],
      ).toEqual({ kind: 'turn-ended', text: 'stopped by user', isError: true });
      expect(run(notification('turn/completed', turnOf('interrupted', null)))[1]).toEqual({
        kind: 'turn-ended',
        text: 'interrupted',
        isError: true,
      });
    });
  });
});

const DEFINITION = (fields: Partial<AgentDefinition>): AgentDefinition => ({
  description: 'an agent',
  tools: ['Bash', 'Read'],
  ...fields,
});

function runInput(fields: Partial<EngineRunInput> = {}): EngineRunInput {
  return {
    plan: {
      kind: 'fresh',
      sessionId: null,
      prompt: { text: 'go', noteIds: [], boardNoteIds: [], unreadable: false },
    },
    task: 'taskAAAA',
    runDir: '/run',
    cwd: '/work/repo',
    env: {},
    model: null,
    effort: null,
    rules: 'BOARD RULES',
    hookCommand: "'rumo' 'internal' 'hook'",
    home: '/srv/ana',
    ...fields,
  };
}

const ROOTS = ['/repo/.git', '/state', '/run'];
const settings = {
  hookCommand: "'rumo' 'internal' 'hook'",
  encodedRules: null,
  writableRoots: ROOTS,
};

describe('the Codex sandbox of a run', () => {
  it('[cli-173] a user task runs with full access', () => {
    expect(codexSandboxFor(undefined, ROOTS)).toEqual({
      mode: 'danger-full-access',
      policy: { type: 'dangerFullAccess' },
    });
  });

  it('[cli-173] an agent that lists no writing tool may only read, with the network on', () => {
    const agent = { name: 'reviewer', definition: DEFINITION({ tools: ['Read', 'Grep', 'Bash'] }) };
    expect(codexSandboxFor(agent, ROOTS)).toEqual({
      mode: 'read-only',
      policy: { type: 'readOnly', networkAccess: true },
    });
  });

  it('[cli-173] an agent that lists a writing tool may write in its directory and the given roots, with the network on', () => {
    const agent = { name: 'coder', definition: DEFINITION({ tools: ['Bash', 'Write'] }) };
    expect(codexSandboxFor(agent, ROOTS)).toEqual({
      mode: 'workspace-write',
      policy: {
        type: 'workspaceWrite',
        writableRoots: ROOTS,
        networkAccess: true,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      },
    });
  });
});

describe('the thread parameters of a Codex run', () => {
  it('[cli-174] never asks for approval, and sends the sandbox mode on the thread and the policy on each turn', () => {
    const agent = { name: 'coder', definition: DEFINITION({ tools: ['Edit'] }) };
    const input = runInput({ agent });
    expect(threadParameters(input, settings)).toMatchObject({
      cwd: '/work/repo',
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
    });
    expect(turnParameters(input, settings)).toMatchObject({
      cwd: '/work/repo',
      approvalPolicy: 'never',
      sandboxPolicy: { type: 'workspaceWrite', writableRoots: ROOTS },
    });
  });

  it('[cli-174] hands the agent prompt to Codex before the board rules, and the rules alone without an agent', () => {
    const agent = { name: 'a', definition: DEFINITION({ prompt: 'You are a reviewer.' }) };
    expect(threadParameters(runInput({ agent }), settings).developerInstructions).toBe(
      'You are a reviewer.\n\nBOARD RULES',
    );
    expect(threadParameters(runInput(), settings).developerInstructions).toBe('BOARD RULES');
  });

  it.each([
    ['the task model', { model: 'gpt-5.1', agent: undefined }, 'gpt-5.1'],
    [
      'the agent model when the task has none',
      { model: undefined, agent: 'gpt-5.1-agent' },
      'gpt-5.1-agent',
    ],
    ['the task model over the agent model', { model: 'gpt-5.1', agent: 'gpt-5.2' }, 'gpt-5.1'],
    ['no model for a Claude alias', { model: 'sonnet', agent: 'gpt-5.2' }, undefined],
    ['no model for a claude- name', { model: 'claude-opus-4', agent: 'gpt-5.2' }, undefined],
    ['no model for a Claude alias on the agent', { model: undefined, agent: 'opus' }, undefined],
    ['no model when none is set', { model: undefined, agent: undefined }, undefined],
  ])('[cli-174] sends %s', (_, models, expected) => {
    const definition = DEFINITION(models.agent === undefined ? {} : { model: models.agent });
    const input = runInput({
      model: models.model ?? null,
      agent: { name: 'a', definition },
    });
    expect(threadParameters(input, settings).model).toBe(expected);
    expect(turnParameters(input, settings).model).toBe(expected);
  });

  it.each([
    ['an effort Codex knows', 'xhigh', 'xhigh'],
    ['no effort', null, undefined],
    ['an effort it does not know', 'extreme', undefined],
  ])('[cli-174] sends %s on each turn', (_, effort, expected) => {
    expect(turnParameters(runInput({ effort }), settings).effort).toBe(expected);
  });

  it.each([
    ['sends the effort the chosen model lists', { model: 'gpt-x', effort: 'low' }, 'low'],
    [
      'drops an effort the chosen model does not list',
      { model: 'gpt-x', effort: 'max' },
      undefined,
    ],
    [
      'drops an effort the default model does not list when no model is chosen',
      { model: null, effort: 'max' },
      undefined,
    ],
    [
      'keeps the effort for a model the list does not know',
      { model: 'gpt-new', effort: 'max' },
      'max',
    ],
  ])('[cli-226] %s', (_, fields, expected) => {
    const models: CodexModel[] = [
      { id: 'gpt-x', name: 'GPT X', efforts: ['low', 'medium'], default: true },
      { id: 'gpt-y', name: 'GPT Y', efforts: ['max'] },
    ];
    const input = runInput(fields);
    expect(turnParameters(input, { ...settings, models }).effort).toBe(expected);
    expect(unlistedEffort(input, models) === null).toBe(expected !== undefined);
  });

  it('[cli-226] keeps the effort when no models were recorded', () => {
    const input = runInput({ effort: 'max' });
    expect(turnParameters(input, settings).effort).toBe('max');
    expect(turnParameters(input, { ...settings, models: [] }).effort).toBe('max');
  });

  it('[cli-174] installs the hook for every tool and for the stop, trusts it, and reads CLAUDE.md as a project doc', () => {
    expect(threadParameters(runInput(), settings).config).toEqual({
      bypass_hook_trust: true,
      hooks: {
        PreToolUse: [
          { matcher: '.*', hooks: [{ type: 'command', command: settings.hookCommand }] },
        ],
        Stop: [{ hooks: [{ type: 'command', command: settings.hookCommand }] }],
      },
      project_doc_fallback_filenames: ['CLAUDE.md'],
      'features.hooks': true,
    });
  });

  it.each([
    ['a user task turns the hooks feature on', undefined, true],
    ['an agent run turns the hooks feature on', DEFINITION({ tools: ['Bash'] }), true],
  ])('[cli-174] %s', (_, definition, expected) => {
    const agent = definition === undefined ? undefined : { name: 'a', definition };
    expect(threadParameters(runInput({ agent }), settings).config?.['features.hooks']).toBe(
      expected,
    );
  });

  it('[cli-174] an agent run puts its rules in the hook command of each tool call, blocks the call when that hook fails, and gives the stop the plain command', () => {
    const agent = { name: 'coder', definition: DEFINITION({ tools: ['Bash'] }) };
    const enforcing = { ...settings, encodedRules: 'eyJhIjoxfQ' };
    expect(threadParameters(runInput({ agent }), enforcing).config?.hooks).toEqual({
      PreToolUse: [
        {
          matcher: '.*',
          hooks: [
            {
              type: 'command',
              command: `${settings.hookCommand} 'eyJhIjoxfQ'`,
              onFailure: 'block',
            },
          ],
        },
      ],
      Stop: [{ hooks: [{ type: 'command', command: settings.hookCommand }] }],
    });
  });

  it.each([
    ['a user task keeps web search', undefined, undefined],
    ['an agent without WebSearch turns it off', DEFINITION({ tools: ['Bash'] }), 'disabled'],
    ['an agent with WebSearch keeps it', DEFINITION({ tools: ['Bash', 'WebSearch'] }), undefined],
    [
      'an agent that lists WebSearch and denies it turns it off',
      DEFINITION({ tools: ['WebSearch'], disallowedTools: ['WebSearch'] }),
      'disabled',
    ],
  ])('[cli-174] %s', (_, definition, expected) => {
    const agent = definition === undefined ? undefined : { name: 'a', definition };
    expect(threadParameters(runInput({ agent }), settings).config?.web_search).toBe(expected);
  });

  it.each([
    ['a user task keeps sub-agents', undefined, undefined],
    ['an agent without Task or Agent turns them off', DEFINITION({ tools: ['Bash'] }), false],
    ['an agent with Task keeps them', DEFINITION({ tools: ['Bash', 'Task'] }), undefined],
    ['an agent with Agent keeps them', DEFINITION({ tools: ['Agent'] }), undefined],
    [
      'an agent that lists Task and denies Agent turns them off',
      DEFINITION({ tools: ['Task'], disallowedTools: ['Agent'] }),
      false,
    ],
  ])('[cli-174] %s', (_, definition, expected) => {
    const agent = definition === undefined ? undefined : { name: 'a', definition };
    expect(threadParameters(runInput({ agent }), settings).config?.['agents.enabled']).toBe(
      expected,
    );
  });
});

describe('the answers to what the Codex app-server asks', () => {
  const approval = (method: string, params: Record<string, unknown> = {}): ServerRequest =>
    ({ method, id: 'r1', params }) as ServerRequest;

  it.each(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'])(
    '[cli-175] %s is accepted in a user task and declined in an agent run',
    (method) => {
      expect(answerServerRequest(approval(method), false)).toEqual({ decision: 'accept' });
      expect(answerServerRequest(approval(method), true)).toEqual({ decision: 'decline' });
    },
  );

  it('[cli-175] extra permissions are granted for the turn in a user task and refused in an agent run', () => {
    const asked = approval('item/permissions/requestApproval', {
      permissions: { network: { enabled: true }, fileSystem: null },
    });
    expect(answerServerRequest(asked, false)).toEqual({
      permissions: { network: { enabled: true } },
      scope: 'turn',
    });
    expect(answerServerRequest(asked, true)).toEqual({ permissions: {}, scope: 'turn' });
  });

  it('[cli-175] a question for the user is answered with no answers so the turn goes on', () => {
    expect(answerServerRequest(approval('item/tool/requestUserInput'), true)).toEqual({
      answers: {},
    });
  });

  it('[cli-175] any other request is answered with method-not-found', () => {
    let thrown: unknown;
    try {
      answerServerRequest(approval('item/tool/call'), false);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RpcError);
    expect((thrown as RpcError).code).toBe(METHOD_NOT_FOUND);
  });
});

describe('the Codex program and its version range', () => {
  it.each([
    ['0.180.0', true, null, false],
    ['0.180.7', true, null, false],
    ['0.181.0-alpha.2', true, null, true],
    ['0.190.1', true, null, true],
    ['1.0.0', true, null, true],
    ['0.179.9', false, '0.179.9 is older than 0.180.0, the oldest this CLI supports', false],
    ['0.170.0', false, '0.170.0 is older than 0.180.0, the oldest this CLI supports', false],
    [null, false, 'its version could not be read', false],
    ['next', false, 'its version could not be read', false],
  ])('[cli-176] version %s: supported %s', (version, supported, problem, newerThanTested) => {
    expect(probeRange(version)).toEqual({ supported, problem, newerThanTested });
  });

  it.each([
    ['codex-cli 0.180.0\n', 0, { installed: true, version: '0.180.0' }],
    ['', 0, { installed: true, version: null }],
    ['command failed', 1, { installed: false, version: null }],
  ])('[cli-176] probes the program: %j exit %i', async (stdout, code, expected) => {
    expect(await probeCodex(async () => ({ code, stdout }))).toEqual(expected);
  });

  it('[cli-176] probes a program that is not installed as absent', async () => {
    const missing = async (): Promise<never> => {
      throw Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' });
    };
    expect(await probeCodex(missing)).toEqual({ installed: false, version: null });
  });
});

describe('the Codex failure note', () => {
  it('[cli-177] a process that ended before its last turn says so with its exit', () => {
    expect(codexFailureReason({ machine: 'mac', result: null, exitCode: 3 })).toBe(
      '`codex` exited on mac before it finished (exit 3).',
    );
    expect(codexFailureReason({ machine: 'mac', result: null, exitCode: null })).toBe(
      '`codex` exited on mac before it finished (exit killed).',
    );
  });

  it.each([
    ['a kind and a message', 'sandboxError: it broke\nmore', 'it broke'],
    ['no kind', 'plain failure', 'plain failure'],
    ['a message that starts with a capital', 'Error: it broke', 'Error: it broke'],
  ])('[cli-177] a failed turn with %s names the first line without the kind', (_, text, line) => {
    expect(codexFailureReason({ machine: 'mac', result: { text }, exitCode: 0 })).toBe(
      `The agent stopped with an error on mac: ${line}.`,
    );
  });

  it.each([
    [
      'unauthorized',
      'unauthorized: token expired',
      'The `codex` login on mac has expired or is missing. Run `codex login` on mac, then Retry.',
    ],
    [
      'usageLimitExceeded',
      'usageLimitExceeded: You hit your usage limit',
      "Codex's usage limit on mac is reached. Retry once it resets.",
    ],
    [
      'modelNotFound with the model in the message',
      "modelNotFound: The 'gpt-9' model does not exist",
      'Codex does not offer the model gpt-9 on mac. Pick another model, then Retry.',
    ],
    [
      'modelNotFound with no model in the message',
      'modelNotFound: no such model',
      'Codex does not offer that model on mac. Pick another model, then Retry.',
    ],
  ])('[cli-221] %s has its own sentence', (_, text, sentence) => {
    expect(codexFailureReason({ machine: 'mac', result: { text }, exitCode: 0 })).toBe(sentence);
  });
});

describe('the directories a Codex agent may write', () => {
  it('[cli-178] a plain checkout gives its .git folder, and the state and run directories follow', () => {
    const repo = tmpDir();
    mkdirSync(path.join(repo, '.git'));
    mkdirSync(path.join(repo, 'src'));
    expect(gitCommonDir(path.join(repo, 'src'))).toBe(path.join(repo, '.git'));
    expect(writableRootsFor({ cwd: repo, runDir: '/run', stateDir: '/state' })).toEqual([
      path.join(repo, '.git'),
      '/state',
      '/run',
    ]);
  });

  it('[cli-178] a worktree gives the common directory of the repository it was made from', () => {
    const base = tmpDir();
    const common = path.join(base, 'main', '.git');
    const gitDir = path.join(common, 'worktrees', 'feature');
    mkdirSync(gitDir, { recursive: true });
    writeFileSync(path.join(gitDir, 'commondir'), '../..\n');
    const worktree = path.join(base, 'feature');
    mkdirSync(worktree);
    writeFileSync(path.join(worktree, '.git'), `gitdir: ${gitDir}\n`);
    expect(gitCommonDir(worktree)).toBe(common);
  });

  it('[cli-178] a directory outside any repository adds only the state and run directories', () => {
    const outside = tmpDir();
    expect(gitCommonDir(outside)).toBeNull();
    expect(writableRootsFor({ cwd: outside, runDir: '/run', stateDir: '/run' })).toEqual(['/run']);
  });
});

describe('the engine key of an agent', () => {
  const entry = (engine: unknown) => ({ description: 'd', tools: ['Bash'], engine });

  it.each(['claude', 'codex', 'claude:kimi'])('[cli-179] accepts engine %s', (engine) => {
    expect(agentProblem('coder', entry(engine))).toBeNull();
  });

  it.each(['Codex', 'codex ', 4, '', 'a:b:c'])('[cli-179] refuses %j naming the key', (engine) => {
    expect(agentProblem('coder', entry(engine))).toMatch(/^agents\.coder\.engine must be/);
  });
});

describe('the engine of a run', () => {
  const agents = { coder: { engine: 'codex' }, plain: {} };

  it.each([
    ['the task engine over the agent', 'claude', 'coder', 'claude'],
    ['the agent engine when the task has none', null, 'coder', 'codex'],
    ['the agent engine when the task does not say', undefined, 'coder', 'codex'],
    ['no engine for an agent without one', null, 'plain', null],
    ['no engine for an agent this machine lacks', null, 'ghost', null],
    ['no engine for a task without an agent', null, null, null],
  ])('[cli-185] %s', (_, taskEngine, agent, expected) => {
    expect(runEngineValue({ engine: taskEngine }, agent, agents)).toBe(expected);
  });
});
