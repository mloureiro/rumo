import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { FEATURES, MAX_ACK_MESSAGES, failRoute } from '@rumo/contract';
import { bindings, open as openEnvelope } from '@rumo/sealing';
import { describe, expect, it, vi } from 'vitest';

import { buildContext } from '../src/commands/context.js';
import { createRunRecords } from '../src/dispatch/run-record.js';
import { createRunFiles } from '../src/shutdown/index.js';
import { workerLogFile } from '../src/dispatch/spawn.js';
import { defaultTitle } from '../src/scheduling/args.js';
import type { TitleAnswer, TitleWriter } from '../src/worker/auto-title.js';
import { deliverKept } from '../src/worker/deliver.js';
import { createEndedInStore } from '../src/worker/ended-in.js';
import { createClaudeEngine } from '../src/worker/engines/claude/engine.js';
import {
  saveEndpointProfile,
  type EndpointProfile,
} from '../src/worker/engines/claude/profiles.js';
import { probesFile } from '../src/worker/engines/probe-store.js';
import { engineHost } from '../src/worker/engines/registry.js';
import { contextWindowsFile } from '../src/worker/context-window.js';
import type { Engine, EngineRunInput } from '../src/worker/engines/engine.js';
import { NOT_MARKED_DONE } from '../src/worker/messages.js';
import { createOutbox, type KeptEnd, type KeptNote } from '../src/worker/outbox.js';
import { createSessionStore } from '../src/worker/sessions.js';
import { createWorktreeLocks } from '../src/worker/worktree-locks.js';
import { execFileText } from '../src/runtime.js';
import { boardFirst, runWorker, type WorkerDeps } from '../src/worker/run.js';
import { sealedNote } from '../src/commands/tasks/notes.js';
import { TransportError } from '../src/transport/request.js';
import { openSession, type Session } from '../src/transport/session.js';
import { WatchStore, type WatchDef } from '../src/watch/store.js';
import { readStoredUsage } from '../src/dispatch/usage.js';
import { createCodexEngine } from '../src/worker/engines/codex/engine.js';
import { bundle } from '../scripts/bundle.ts';
import type { ApiStub } from './support/api-stub.js';
import {
  THREAD as CODEX_THREAD,
  TURN as CODEX_TURN,
  agentMessage,
  commandCompleted,
  commandStarted,
  fileChange,
  itemCompleted,
  itemStarted,
  message as codexMessage,
  turnCompleted,
  turnStarted,
} from './support/codex-notifications.js';
import {
  fakeCodexStarter,
  readFakeLog,
  writeScenario,
  type FakeScenario,
} from './support/fake-codex.js';
import { useRig } from './support/harness.js';
import { tmpDir } from './support/files.js';

vi.setConfig({ testTimeout: 15_000 });

const rig = useRig();
const PROCESS = { RUMO_WORKER_SPAWN: 'process' } as const;
const TASK = 'taskAAAA';
const DIR = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';

const FAKE_CLAUDE = `
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const log = process.env.FAKE_LOG;
const note = (entry) => fs.appendFileSync(log, JSON.stringify(entry) + '\\n');
const out = (event) => console.log(JSON.stringify(event));
process.on('SIGINT', () => {
  note({ kind: 'signal', signal: 'SIGINT' });
  if (process.env.FAKE_IGNORE_INTERRUPT !== '1') process.exit(130);
});
const rl = readline.createInterface({ input: process.stdin });
const replaying = process.argv.includes('--replay-user-messages');
const replay = (sent) => out({ type: 'user', isReplay: true, uuid: sent.uuid, message: sent.message });
let first = true;
let keep = false;
let queue = false;
rl.on('line', (line) => {
  const sent = JSON.parse(line);
  const text = sent.message.content[0].text;
  if (!first) {
    note({ kind: 'later', text });
    if (replaying && !queue) replay(sent);
    if (/Pause|pause/.test(text) && !keep) {
      out({ type: 'result', subtype: 'success', is_error: false, result: 'paused' });
    }
    return;
  }
  first = false;
  keep = text.includes('#keep');
  queue = text.includes('#queue');
  note({ kind: 'prompt', text, argv: process.argv.slice(2), env: process.env.RUMO_RESTRICTED || '', path: process.env.PATH, cwd: process.cwd(), startDir: process.env.RUMO_START_DIR });
  out({ type: 'system', subtype: 'init', session_id: process.argv.includes('--resume') && !process.argv.includes('--fork-session') ? process.argv[process.argv.indexOf('--resume') + 1] : process.argv[process.argv.indexOf('--session-id') + 1], model: process.env.FAKE_MODEL || 'fake-model' });
  if (text.includes('#unread')) return;
  if (replaying) replay(sent);
  if (text.includes('#usage')) {
    out({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'main' }], usage: { input_tokens: 50000, output_tokens: 3 } } });
    out({ type: 'assistant', parent_tool_use_id: 'toolu_sub', message: { content: [{ type: 'text', text: 'sub' }], usage: { input_tokens: 4321 } } });
    out({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', utilization: 0.37, resetsAt: Math.floor(Date.now() / 1000) + 3600 } });
  }
  if (text.includes('#tool')) {
    out({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }], usage: { input_tokens: 0 } } });
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'listing' }] } });
  }
  if (text.includes('#hold')) return;
  if (text.includes('#move-done')) {
    note({ kind: 'moving' });
    const go = path.join(process.env.FAKE_RUN, 'taskAAAA.go');
    const timer = setInterval(() => {
      if (!fs.existsSync(go)) return;
      clearInterval(timer);
      out({ type: 'result', subtype: 'success', is_error: false, result: 'moved' });
    }, 10);
    return;
  }
  const said = (entry) => fs.appendFileSync(path.join(process.env.FAKE_RUN, 'taskAAAA.said'), JSON.stringify(entry) + '\\n');
  const digest = (value) => require('node:crypto').createHash('sha256').update(value.replace(/\\s+/g, ' ').trim()).digest('hex');
  if (text.includes('#unauthorized')) {
    out({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 401 {"type":"error","error":{"type":"invalid_authentication_error","message":"The API Key appears to be invalid"}}' });
    return;
  }
  if (text.includes('#error')) {
    out({ type: 'result', subtype: 'error', is_error: true, result: 'boom' });
    return;
  }
  if (text.includes('#twice')) {
    out({ type: 'result', subtype: 'success', is_error: false, result: 'first reply' });
    out({ type: 'result', subtype: 'success', is_error: false, result: 'second reply' });
    return;
  }
  if (text.includes('#same')) {
    said({ kind: 'comment', digest: digest('the  answer\\n') });
    out({ type: 'result', subtype: 'success', is_error: false, result: 'the answer' });
    return;
  }
  if (text.includes('#asked')) {
    said({ kind: 'ask' });
    out({ type: 'result', subtype: 'success', is_error: false, result: 'waiting for you' });
    return;
  }
  if (text.includes('#suggest-long')) {
    out({ type: 'result', subtype: 'success', is_error: false, result: 'summary\\n\\n<suggested-reply>' + 'x'.repeat(9000) + '</suggested-reply>' });
    return;
  }
  if (text.includes('#suggest-same')) {
    said({ kind: 'comment', digest: digest('summary') });
    out({ type: 'result', subtype: 'success', is_error: false, result: 'summary\\n\\n<suggested-reply>Go ahead</suggested-reply>' });
    return;
  }
  if (text.includes('#suggest')) {
    out({ type: 'result', subtype: 'success', is_error: false, result: 'summary\\n\\n<suggested-reply>Go ahead</suggested-reply>' });
    return;
  }
  const modelUsage = text.includes('#window') ? { 'fake-model': { contextWindow: 1000000 } } : {};
  out({ type: 'result', subtype: 'success', is_error: false, result: 'done', modelUsage });
});
rl.on('close', () => {
  note({ kind: 'stdin-closed' });
  if (process.env.FAKE_IGNORE_INTERRUPT === '1') { setInterval(() => undefined, 1 << 30); return; }
  process.exit(0);
});
`;

interface Entry {
  readonly kind: string;
  readonly [key: string]: unknown;
}

async function until(ready: () => boolean | Promise<boolean>, what: string, ms = 8_000) {
  const deadline = Date.now() + ms;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function plain(stub: ApiStub, body: string, author = 'system', kind = 'event') {
  return stub.open(
    bindings.note({ field: 'note.body', taskId: TASK, author: author as 'system', kind }),
    body,
  );
}

async function setup(
  prompt: string,
  options: {
    config?: string;
    env?: Record<string, string>;
    agent?: string;
    forkOf?: string;
    features?: readonly string[];
    title?: string;
  } = {},
) {
  const home = tmpDir();
  const log = path.join(home, 'claude.log');
  const script = path.join(home, 'claude.cjs');
  writeFileSync(script, FAKE_CLAUDE);
  const rigged = await rig({
    env: { ...PROCESS, FAKE_LOG: log, ...options.env },
    ...(options.features === undefined ? {} : { board: { features: options.features } }),
    config: `machine: test-machine\ndirs:\n  - id: ${DIR}\n    path: ${home}\n${options.config ?? ''}`,
  });
  const base = buildContext(rigged.cli.test.rt, {});
  const context = { ...base, rt: { ...base.rt, env: { ...base.rt.env, FAKE_RUN: base.dirs.run } } };
  await rigged.stub.addTask({
    id: TASK,
    status: 'running',
    machine: 'test-machine',
    directoryId: DIR,
    input: prompt,
    ...(options.agent === undefined ? {} : { agent: options.agent }),
    ...(options.forkOf === undefined ? {} : { forkOf: options.forkOf }),
    ...(options.title === undefined ? {} : { title: options.title }),
  });
  rigged.stub.patch(TASK, { run: 'runAAAAAAAAAAAAAA', autoDone: true });
  const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, startOptions) =>
    spawn(process.execPath, [script, ...args], {
      cwd: startOptions.cwd,
      env: startOptions.env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  const entries = (): Entry[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Entry)
      : [];
  const args = (): string[] =>
    (entries().find((entry) => entry.kind === 'prompt')?.argv as string[]) ?? [];
  const fast: WorkerDeps = {
    startClaude,
    tickMs: 20,
    heartbeatMs: 10_000,
    uploadMs: 30,
    stopKillMs: 150,
  };
  return { rigged, stub: rigged.stub, context, home, entries, args, fast, startClaude };
}

async function agentMovesTask(
  stub: ApiStub,
  context: { dirs: { run: string } },
  entries: () => Entry[],
  status: 'done' | 'needs-me',
) {
  await until(
    () => entries().some((entry) => entry.kind === 'moving'),
    'the agent to reach its move',
  );
  stub.patch(TASK, { status });
  writeFileSync(path.join(context.dirs.run, `${TASK}.go`), '');
}

async function systemNotes(stub: ApiStub): Promise<string[]> {
  return Promise.all(
    stub
      .bodies('add-note')
      .filter((body) => body.author === 'system')
      .map((body) => plain(stub, String(body.body), 'system', 'comment')),
  );
}

async function agentReplies(stub: ApiStub): Promise<string[]> {
  return Promise.all(
    stub
      .bodies('add-note')
      .filter((body) => body.author === 'agent')
      .map((body) => plain(stub, String(body.body), 'agent', 'comment')),
  );
}

describe('the end of a run on an auto-done task', () => {
  it('[cli-105] a clean result with the task still running moves it to needs-me with a system note', async () => {
    const { stub, context, fast } = await setup('hello');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(await systemNotes(stub)).toEqual([NOT_MARKED_DONE]);
  });

  it('[cli-105] a task the agent moved to done during the run stays done and gets no note', async () => {
    const { stub, context, fast, entries } = await setup('#move-done');
    const finished = runWorker(context, TASK, fast);
    await agentMovesTask(stub, context, entries, 'done');
    expect(await finished).toBe(0);
    expect(stub.tasks.get(TASK)?.status).toBe('done');
    expect(await systemNotes(stub)).toEqual([]);
  });

  it('[cli-105] a note that is refused is logged and the task still moves to needs-me', async () => {
    const { stub, context, fast } = await setup('#same');
    stub.refuse('add-note', 409);
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(
      'WARN the auto-done note was not posted',
    );
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });
});

describe('the reply of each turn', () => {
  it('[cli-091] posts the reply of a turn as an agent comment before the task moves to needs-me', async () => {
    const { stub, context, fast } = await setup('hello');
    stub.patch(TASK, { autoDone: false });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual(['done']);
    expect(stub.bodies('add-note')[0]).toMatchObject({
      id: TASK,
      author: 'agent',
      kind: 'comment',
    });
    const commands = stub.commands();
    expect(commands.indexOf('add-note')).toBeGreaterThan(-1);
    expect(commands.indexOf('add-note')).toBeLessThan(commands.lastIndexOf('update-task'));
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-091] posts one note per turn in the order the turns ended', async () => {
    const { stub, context, fast } = await setup('#twice');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual(['first reply', 'second reply']);
  });

  it('[cli-091] posts nothing for an error result', async () => {
    const { stub, context, fast } = await setup('#error');
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(await agentReplies(stub)).toEqual([]);
  });

  it('[cli-091] logs a WARN when the reply is refused, does not send it again and still ends the run', async () => {
    const { stub, context, fast } = await setup('hello');
    stub.patch(TASK, { autoDone: false });
    stub.refuse('add-note', 409);
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(
      'WARN the reply was not posted',
    );
    expect(stub.bodies('add-note')).toHaveLength(1);
    expect(createOutbox(context.dirs.state).tasks()).toEqual([]);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-092] posts no reply when the agent already commented the same text during the turn', async () => {
    const { stub, context, fast } = await setup('#same');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual([]);
  });

  it('[cli-092] posts no reply when the agent asked a question during the turn', async () => {
    const { stub, context, fast } = await setup('#asked');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual([]);
  });
});

describe('the suggested reply of a turn', () => {
  const suggestionOf = async (stub: ApiStub): Promise<string | null> => {
    const note = stub.bodies('add-note').find((body) => body.author === 'agent');
    if (note?.suggestion === undefined) return null;
    return stub.open(
      bindings.note({
        field: 'note.suggestion',
        taskId: TASK,
        author: 'agent',
        kind: 'comment',
      }),
      String(note.suggestion),
    );
  };

  it('[cli-097] posts the reply without its trailing block and seals the block as the suggestion', async () => {
    const { stub, context, fast } = await setup('#suggest');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual(['summary']);
    expect(await suggestionOf(stub)).toBe('Go ahead');
  });

  it('[cli-096] passes the rules of the task to claude with its id', async () => {
    const { context, fast, args } = await setup('hello');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    const rules = args()[args().indexOf('--append-system-prompt') + 1] ?? '';
    expect(rules).toContain(`rumo task ${TASK}`);
    expect(rules).toContain(`rumo move ${TASK} done`);
  });

  it.each([
    {
      server: 'with',
      features: FEATURES,
      asked: true,
      mode: 'follow-ups of this task start by themselves',
    },
    {
      server: 'without',
      features: FEATURES.filter((feature) => feature !== 'follow-up-start'),
      asked: undefined,
      mode: 'follow-ups of this task are proposals',
    },
  ])('[cli-121] tells the run its follow-up mode $server follow-up-start', async (row) => {
    const { stub, context, fast, args } = await setup('hello', { features: row.features });
    stub.patch(TASK, { startsFollowUps: true });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(stub.bodies('get-task')[0]?.withFollowUpStart).toBe(row.asked);
    expect(args()[args().indexOf('--append-system-prompt') + 1]).toContain(row.mode);
  });

  it('[cli-098] leaves a suggestion too long to seal out with a warning and still posts the reply', async () => {
    const { stub, context, fast } = await setup('#suggest-long');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual(['summary']);
    expect(await suggestionOf(stub)).toBeNull();
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(
      'WARN the suggested reply was too long and was left out',
    );
  });

  it('[cli-097] posts no second note when the agent already commented the summary', async () => {
    const { stub, context, fast } = await setup('#suggest-same');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual([]);
  });
});

describe('the notes a prompt hands over', () => {
  const RUN = 'runAAAAAAAAAAAAAA';

  async function resuming(prompt: string) {
    const rigged = await setup(prompt);
    createSessionStore(rigged.context.dirs.state).record(TASK, SESSION);
    rigged.stub.patch(TASK, { sessionId: SESSION, next: 'resume' });
    await rigged.stub.addNote(TASK, { author: 'agent', kind: 'comment', text: 'working' });
    return rigged;
  }

  const prompts = (entries: () => Entry[]): string[] =>
    entries()
      .filter((entry) => entry.kind === 'prompt')
      .map((entry) => String(entry.text));

  it('[cli-103] acknowledges the notes of the prompt with the run fence once the agent has it', async () => {
    const { stub, context, fast, entries } = await resuming('first prompt');
    const first = await stub.addNote(TASK, { author: 'user', kind: 'comment', text: 'Use tabs' });
    await stub.addNote(
      TASK,
      { author: 'user', kind: 'comment', text: 'Seen before' },
      { deliveredAt: '2026-01-01T00:00:00.000Z' },
    );
    await stub.addNote(TASK, { author: 'system', kind: 'event', text: 'Queued for a fresh run.' });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    await until(() => stub.bodies('ack-messages').length > 0, 'the acknowledgement');
    expect(prompts(entries)).toHaveLength(1);
    expect(stub.bodies('ack-messages')).toEqual([{ id: TASK, run: RUN, ids: [first.id] }]);
  });

  it('[cli-103] a note of the prompt whose acknowledgement failed is not sent again by the inbox', async () => {
    const { stub, context, fast, entries } = await resuming('first prompt');
    await stub.addNote(
      TASK,
      { author: 'user', kind: 'comment', text: 'Use tabs' },
      { pending: true },
    );
    stub.failOnce('ack-messages');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    await until(() => stub.bodies('ack-messages').length > 1, 'the retried acknowledgement');
    expect(prompts(entries)).toHaveLength(1);
    expect(entries().filter((entry) => entry.kind === 'later')).toHaveLength(0);
  });

  it('[cli-103] a note of a prompt the agent never took in is not acknowledged', async () => {
    const { stub, context, fast, entries } = await resuming('first prompt');
    const note = await stub.addNote(TASK, {
      author: 'user',
      kind: 'comment',
      text: 'Use tabs #unread',
    });
    const done = runWorker(context, TASK, fast);
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    await new Promise((resolve) => setTimeout(resolve, 150));
    stub.requestStop(TASK);
    await done;
    const ids = stub.bodies('ack-messages').flatMap((body) => body.ids as string[]);
    expect(ids).not.toContain(note.id);
    expect(entries().filter((entry) => entry.kind === 'later')).toHaveLength(0);
  });

  it('[cli-103] the run ends only after the acknowledgement of the prompt notes is stored', async () => {
    const { stub, context, fast, entries } = await resuming('first prompt');
    await stub.addNote(TASK, { author: 'user', kind: 'comment', text: 'Use tabs #move-done' });
    const release = stub.holdCommand('ack-messages');
    const done = runWorker(context, TASK, fast);
    await until(() => stub.commands().includes('ack-messages'), 'the acknowledgement');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(stub.bodies('update-task').some((body) => body.status !== undefined)).toBe(false);
    release();
    await agentMovesTask(stub, context, entries, 'done');
    await done;
    expect(stub.tasks.get(TASK)?.status).toBe('done');
  });

  it('[cli-103] a resume after a run that ended without a reply does not carry the notes again', async () => {
    const { stub, context, fast, entries } = await resuming('first prompt');
    await stub.addNote(TASK, { author: 'user', kind: 'comment', text: 'Use tabs #error' });
    expect(await runWorker(context, TASK, fast)).toBe(1);
    stub.patch(TASK, { sessionId: SESSION, next: 'resume', status: 'running', run: RUN });
    await runWorker(context, TASK, fast);
    const [first, second] = prompts(entries);
    expect(first).toContain('Use tabs');
    expect(second).toBe('Continue where you left off.');
  });

  it('[cli-103] a fresh run hands the owner notes of the thread after its prompt and acknowledges them', async () => {
    const { stub, context, fast, entries } = await setup('first prompt');
    await stub.addNote(TASK, { author: 'agent', kind: 'comment', text: 'answered' });
    const wrote = await stub.addNote(TASK, {
      author: 'user',
      kind: 'comment',
      text: 'Try the other library',
    });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    await until(() => stub.bodies('ack-messages').length > 0, 'the acknowledgement');
    expect(prompts(entries)).toEqual([
      `first prompt\n\nThe user wrote on task ${TASK} since its last run:\n\nTry the other library\n\nEarlier notes are on the thread: run \`rumo show ${TASK}\` to read them.`,
    ]);
    expect(stub.bodies('ack-messages')).toEqual([{ id: TASK, run: RUN, ids: [wrote.id] }]);
  });

  it('[cli-104] reads the inbox only after the reply of the turn is stored', async () => {
    const { stub, context, fast, entries } = await setup('hello');
    const release = stub.holdCommand('add-note');
    const done = runWorker(context, TASK, { ...fast, tickMs: 60_000 });
    await until(() => stub.commands().includes('add-note'), 'the reply');
    await stub.sendToRun(TASK, 'Pause now');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stub.commands()).not.toContain('run-inbox');
    release();
    await done;
    const commands = stub.commands();
    expect(commands.indexOf('run-inbox')).toBeGreaterThan(commands.indexOf('add-note'));
    expect(entries().filter((entry) => entry.kind === 'later')).toHaveLength(1);
    expect(String(entries().find((entry) => entry.kind === 'later')?.text)).toContain('Pause now');
  });
});

describe('the inbox of a run', () => {
  it('[cli-075] hands the agent a message the user sent and acknowledges it once', async () => {
    const { stub, context, entries, fast } = await setup('#hold wait');
    const done = runWorker(context, TASK, fast);
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    await stub.sendToRun(TASK, 'please also check the docs');
    await until(() => entries().some((entry) => entry.kind === 'later'), 'the message');
    const later = entries().find((entry) => entry.kind === 'later');
    expect(String(later?.text)).toContain('please also check the docs');
    await until(() => stub.bodies('ack-messages').length > 0, 'the acknowledgement');
    expect(stub.bodies('ack-messages')[0]).toMatchObject({ ids: ['n1'] });
    stub.requestStop(TASK);
    await done;
    expect(entries().filter((entry) => entry.kind === 'later')).toHaveLength(1);
  });

  it('[cli-103] a message the agent queued and never took in is sent once and not acknowledged', async () => {
    const { stub, context, entries, fast } = await setup('#hold #queue wait');
    const done = runWorker(context, TASK, fast);
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    await stub.sendToRun(TASK, 'also print the date');
    await until(() => entries().some((entry) => entry.kind === 'later'), 'the message');
    await until(() => stub.commands().filter((c) => c === 'run-inbox').length > 6, 'several ticks');
    stub.requestStop(TASK);
    await done;
    expect(entries().filter((entry) => entry.kind === 'later')).toHaveLength(1);
    const ids = stub.bodies('ack-messages').flatMap((body) => body.ids as string[]);
    expect(ids).toEqual([]);
  });

  it('[cli-075] acknowledges a full inbox in batches the contract accepts', async () => {
    const { stub, context, entries, fast } = await setup('#hold wait');
    const done = runWorker(context, TASK, fast);
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    for (let index = 0; index < MAX_ACK_MESSAGES + 20; index += 1) {
      await stub.sendToRun(TASK, `message ${index}`);
    }
    const acknowledged = (): string[] =>
      stub.bodies('ack-messages').flatMap((body) => body.ids as string[]);
    await until(
      () => new Set(acknowledged()).size === MAX_ACK_MESSAGES + 20,
      'every acknowledgement',
    );
    for (const body of stub.bodies('ack-messages')) {
      expect((body.ids as string[]).length).toBeLessThanOrEqual(MAX_ACK_MESSAGES);
    }
    stub.requestStop(TASK);
    await done;
  });

  it('[cli-074] a stop interrupts the agent, closes its stdin and kills it only after the grace', async () => {
    const { stub, context, entries, fast } = await setup('#hold forever', {
      env: { FAKE_IGNORE_INTERRUPT: '1' },
    });
    const done = runWorker(context, TASK, { ...fast, stopKillMs: 400 });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    stub.requestStop(TASK);
    await until(() => entries().some((entry) => entry.kind === 'signal'), 'the interrupt');
    const startedAt = Date.now();
    await until(() => entries().some((entry) => entry.kind === 'stdin-closed'), 'stdin to close');
    expect(await done).toBe(0);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250);
    expect(stub.bodies('ack-messages').some((body) => body.stop === true)).toBe(true);
    expect(stub.commands()).toContain('stopped');
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(await plain(stub, String(stub.bodies('stopped')[0]?.body))).toBe('Stopped by you.');
  });

  it('[cli-074] a stop interrupts the agent at once when it follows the interrupt', async () => {
    const { stub, context, entries, fast } = await setup('#hold forever');
    const done = runWorker(context, TASK, { ...fast, stopKillMs: 5_000 });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    stub.requestStop(TASK);
    expect(await done).toBe(0);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });
});

describe('the liveness of a run', () => {
  it('[cli-066] passes on a heartbeat only while the agent shows signs of life', async () => {
    const { stub, context, entries, fast } = await setup('#hold quiet');
    const done = runWorker(context, TASK, { ...fast, heartbeatMs: 15 });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    await new Promise((resolve) => setTimeout(resolve, 400));
    const quiet = stub.bodies('heartbeat').length;
    expect(quiet).toBeGreaterThanOrEqual(1);
    expect(quiet).toBeLessThanOrEqual(3);
    stub.requestStop(TASK);
    await done;
  });
});

describe('a machine that sleeps', () => {
  it('[cli-073] a jump of the clock is not inactivity and does not tell the board the agent was active', async () => {
    const { stub, context, entries, fast } = await setup('#unread quiet', {
      config: 'inactivityMinutes: 1\n',
    });
    let offset = 0;
    let ticks = 0;
    const done = runWorker(context, TASK, {
      ...fast,
      heartbeatMs: 15,
      now: () => {
        ticks += 1;
        return Date.now() + offset;
      },
    });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    const seen = ticks;
    await until(() => ticks >= seen + 2, 'two ticks before the jump');
    await until(() => stub.bodies('heartbeat').length >= 2, 'the heartbeat of the first output');
    const before = stub.bodies('heartbeat').length;
    offset = 90_000;
    const jumped = ticks;
    await until(
      () =>
        existsSync(workerLogFile(context, TASK)) &&
        readFileSync(workerLogFile(context, TASK), 'utf8').includes('the clock jumped'),
      'the jump in the worker log',
    );
    await until(
      () => ticks >= jumped + 2 || stub.commands().includes('fail'),
      'two ticks after the jump',
    );
    expect(stub.commands()).not.toContain('fail');
    expect(stub.bodies('heartbeat').length).toBe(before);
    stub.requestStop(TASK);
    expect(await done).toBe(0);
  });
});

describe('pausing a run', () => {
  it('[cli-075] a lane pause file tells the agent to pause with the lane wording and pauses the task without the shutdown wording', async () => {
    const { stub, context, entries, fast } = await setup('#hold wait', {
      config: 'lanes:\n  general:\n    slots: 1\n',
    });
    const done = runWorker(context, TASK, { ...fast, lanePauseGraceMs: 60_000 });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    createRunRecords(context.dirs.run).requestPause(TASK, new Date());
    await until(() => entries().some((entry) => entry.kind === 'later'), 'the pause message');
    expect(String(entries().find((entry) => entry.kind === 'later')?.text)).toMatch(
      /lane needs the slot/,
    );
    expect(await done).toBe(0);
    expect(stub.tasks.get(TASK)).toMatchObject({ status: 'todo', paused: true });
    const reported = await plain(stub, String(stub.bodies('pause')[0]?.body));
    expect(reported).toContain('its general lane needed the slot');
    expect(reported).not.toMatch(/shut/);
  });

  it('[cli-075] an agent that ignores the lane pause is interrupted after the grace and the task still pauses', async () => {
    const { stub, context, entries, fast } = await setup('#hold #keep wait');
    const done = runWorker(context, TASK, { ...fast, lanePauseGraceMs: 100 });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    createRunRecords(context.dirs.run).requestPause(TASK, new Date());
    expect(await done).toBe(0);
    expect(entries().map((entry) => entry.kind)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^(signal|stdin-closed)$/)]),
    );
    expect(stub.tasks.get(TASK)).toMatchObject({ status: 'todo', paused: true });
    expect(await plain(stub, String(stub.bodies('pause')[0]?.body))).toContain(
      'lane needed the slot',
    );
  });
});

function pendingTitle() {
  const signals: (AbortSignal | undefined)[] = [];
  let answer: (answer: TitleAnswer) => void = () => undefined;
  const writer: TitleWriter = ({ signal }) =>
    new Promise((resolve) => {
      signals.push(signal);
      answer = resolve;
      const dropped = () => resolve({ problem: 'aborted' });
      if (signal?.aborted === true) dropped();
      else signal?.addEventListener('abort', dropped);
    });
  return { writer, signals, answer: (title: string) => answer({ title }) };
}

async function setupTitled(prompt: string, options: Parameters<typeof setup>[1] = {}) {
  const set = await setup(prompt, { ...options, title: defaultTitle(prompt) });
  await set.stub.setTitleRules(
    1,
    JSON.stringify({ version: 1, rules: [{ pattern: '.', title: 'name it' }] }),
  );
  return set;
}

const sentTitles = (stub: ApiStub) => stub.titleChanges.filter((body) => body.title !== undefined);

describe('a title that is still being written when the run ends', () => {
  it('[cli-144] a shutdown pauses the task without waiting for it, and drops it', async () => {
    const { stub, context, fast } = await setupTitled('#hold forever');
    const title = pendingTitle();
    const signals = new EventEmitter();
    const done = runWorker(context, TASK, {
      ...fast,
      titleWriter: title.writer,
      signals: signals as NodeJS.Process,
    });
    await until(() => title.signals.length === 1, 'the title to be asked for');
    createRunFiles(context.dirs.run).requestShutdown(TASK, new Date(Date.now() + 2_000));
    signals.emit('SIGUSR2');
    await until(() => stub.bodies('pause').length === 1, 'the pause report');
    expect(await done).toBe(0);
    expect(stub.tasks.get(TASK)).toMatchObject({ status: 'todo', paused: true });
    expect(sentTitles(stub)).toEqual([]);
  });

  it('[cli-144] a finished task leaves running first, keeps its run files and then takes the title', async () => {
    const { stub, context, fast } = await setupTitled('hello');
    const title = pendingTitle();
    const done = runWorker(context, TASK, { ...fast, titleWriter: title.writer });
    await until(() => title.signals.length === 1, 'the title to be asked for');
    await until(() => stub.tasks.get(TASK)?.status === 'needs-me', 'the task to reach needs-me');
    await new Promise((resolve) => setTimeout(resolve, 200));
    const files = createRunFiles(context.dirs.run);
    expect(files.tasksWith('pid')).toEqual([TASK]);
    title.answer('A written title');
    expect(await done).toBe(0);
    expect(
      await stub.open(bindings.title({ task: TASK }), String(sentTitles(stub)[0]?.title)),
    ).toBe('A written title');
    expect(files.tasksWith('pid')).toEqual([]);
  });

  it('[cli-144] a pause signal after the agent ended is still handled and does not pause the task', async () => {
    const { stub, context, entries, fast } = await setup('#move-done');
    const signals = new EventEmitter();
    const done = runWorker(context, TASK, { ...fast, signals: signals as NodeJS.Process });
    await until(() => entries().some((entry) => entry.kind === 'moving'), 'the agent to reach it');
    const release = stub.holdCommand('get-task');
    const before = stub.bodies('get-task').length;
    writeFileSync(path.join(context.dirs.run, `${TASK}.go`), '');
    await until(() => stub.bodies('get-task').length > before, 'the end of the run');
    expect(signals.listenerCount('SIGUSR2')).toBe(1);
    signals.emit('SIGUSR2');
    release();
    expect(await done).toBe(0);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(stub.bodies('pause')).toEqual([]);
    expect(signals.listenerCount('SIGUSR2')).toBe(0);
  });

  it('[cli-144] a lane pause is reported while it is pending, and drops it', async () => {
    const { stub, context, fast } = await setupTitled('#hold wait', {
      config: 'lanes:\n  general:\n    slots: 1\n',
    });
    const title = pendingTitle();
    const done = runWorker(context, TASK, {
      ...fast,
      titleWriter: title.writer,
      lanePauseGraceMs: 60_000,
    });
    await until(() => title.signals.length === 1, 'the title to be asked for');
    createRunRecords(context.dirs.run).requestPause(TASK, new Date());
    await until(() => stub.bodies('pause').length === 1, 'the pause report');
    expect(await done).toBe(0);
    expect(title.signals[0]?.aborted).toBe(true);
    expect(sentTitles(stub)).toEqual([]);
  });
});

describe('a task that leaves running while its agent lives', () => {
  it('[cli-075] closes the input of the agent once the board no longer has the task running and ends the worker quietly', async () => {
    const { stub, context, entries, fast } = await setup('#hold asked');
    const done = runWorker(context, TASK, { ...fast, leftRunningGraceMs: 5_000 });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    stub.patch(TASK, { status: 'needs-me' });
    await until(() => entries().some((entry) => entry.kind === 'stdin-closed'), 'stdin to close');
    expect(await done).toBe(0);
    expect(stub.commands()).not.toContain('fail');
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });
});

describe('the limits of a run inside the worker', () => {
  it('[cli-073] interrupts an agent that is idle past the inactivity limit and moves the task to needs-me', async () => {
    const { stub, context, fast } = await setup('#hold quiet', {
      config: 'inactivityMinutes: 0.002\n',
    });
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toMatch(
      /no tool call for 0.002 minutes/,
    );
  });

  it('[cli-073] interrupts a run that lasts past the maximum run hours', async () => {
    const { stub, context, fast } = await setup('#hold long', { config: 'maxRunHours: 0.00002\n' });
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toMatch(
      /longest a run may take/,
    );
  });
});

describe('the engine of a task', () => {
  it.each([
    { server: 'with', features: FEATURES, asked: true },
    {
      server: 'without',
      features: FEATURES.filter((feature) => feature !== 'engines'),
      asked: undefined,
    },
  ])(
    '[cli-162] reads the task $server engines with the engine key only on a server that has it',
    async (row) => {
      const { stub, context, fast } = await setup('hello', { features: row.features });
      expect(await runWorker(context, TASK, fast)).toBe(0);
      expect(stub.bodies('get-task')[0]?.withEngine).toBe(row.asked);
    },
  );

  it.each([
    {
      engine: 'gemini',
      note: 'The worker could not start: Gemini is not installed on test-machine.',
    },
    {
      engine: 'claude:kimi',
      note: "The worker could not start: the endpoint profile kimi is not on this machine: add it with `rumo engines profile add kimi`, or change the task's engine",
    },
  ])(
    '[cli-162] fails the start of a task on $engine, which this worker does not have, with a note',
    async (row) => {
      const { stub, context, fast, entries } = await setup('hello');
      stub.patch(TASK, { engine: row.engine });
      expect(await runWorker(context, TASK, fast)).toBe(1);
      expect(entries()).toEqual([]);
      expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toBe(row.note);
    },
  );
});

describe('an agent that cannot be started', () => {
  it('[cli-157] fails the task with a note naming the spawn error and ends the worker', async () => {
    const { stub, context, home, fast } = await setup('go');
    const missing = path.join(home, 'no-such-claude');
    const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, startOptions) =>
      spawn(missing, [...args], {
        cwd: startOptions.cwd,
        env: startOptions.env,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    expect(await runWorker(context, TASK, { ...fast, startClaude })).toBe(1);
    expect(stub.bodies('fail')).toHaveLength(1);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toBe(
      `The agent could not be started: spawn ${missing} ENOENT`,
    );
  });
});

describe('the transcript of a run', () => {
  it('[cli-077] uploads sealed events while the run goes and at its end, with the main agent context and no subagent usage', async () => {
    const { stub, context, fast } = await setup('#usage #tool go');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    const [run] = stub.uploads(TASK);
    const kinds = run?.events.map((event) => event.kind) ?? [];
    expect(kinds).toEqual(
      expect.arrayContaining(['text', 'tool_use', 'tool_result', 'result', 'context']),
    );
    const context_ = run?.events.find((event) => event.kind === 'context');
    const data = await openEnvelope(
      stub.keys,
      bindings.transcript({
        field: 'tr.data',
        taskId: TASK,
        runId: run?.runId ?? '',
        seq: context_?.seq ?? 0,
      }),
      context_?.data ?? '',
    );
    expect(JSON.parse(data)).toMatchObject({ used: 50_000, model: 'fake-model' });
    expect(data).not.toContain('4321');
    const output = run?.events.find((event) => event.kind === 'tool_result');
    expect(
      await openEnvelope(
        stub.keys,
        bindings.transcript({
          field: 'tr.output',
          taskId: TASK,
          runId: run?.runId ?? '',
          seq: output?.seq ?? 0,
        }),
        output?.output ?? '',
      ),
    ).toBe('listing');
  });

  it('[cli-078] sends no transcript when the board has no transcripts feature', async () => {
    const home = tmpDir();
    const rigged = await rig({
      env: { ...PROCESS },
      board: { features: ['run-inbox'] },
      config: `machine: test-machine\ndirs:\n  - id: ${DIR}\n    path: ${home}\n`,
    });
    const script = path.join(home, 'claude.cjs');
    writeFileSync(script, FAKE_CLAUDE);
    const log = path.join(home, 'claude.log');
    const context = buildContext(rigged.cli.test.rt, {});
    await rigged.stub.addTask({
      id: TASK,
      status: 'running',
      machine: 'test-machine',
      directoryId: DIR,
      input: '#usage',
    });
    rigged.stub.patch(TASK, { run: 'runAAAAAAAAAAAAAA' });
    const rt = { ...context.rt, env: { ...context.rt.env, FAKE_LOG: log } };
    const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, options) =>
      spawn(process.execPath, [script, ...args], {
        cwd: options.cwd,
        env: { ...options.env, FAKE_LOG: log },
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    expect(
      await runWorker({ ...context, rt }, TASK, { startClaude, tickMs: 20, uploadMs: 20 }),
    ).toBe(0);
    expect(rigged.stub.commands()).not.toContain('transcript');
  });

  it('[cli-068] records the rate limit the agent reports where the tick reads it', async () => {
    const { context, fast } = await setup('#usage go');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(readStoredUsage(path.join(context.dirs.state, 'usage.json')).fiveHour?.utilization).toBe(
      0.37,
    );
  });
});

async function contexts(stub: ApiStub, run: number): Promise<unknown[]> {
  const upload = stub.uploads(TASK)[run];
  return Promise.all(
    (upload?.events ?? [])
      .filter((event) => event.kind === 'context')
      .map(async (event): Promise<unknown> => {
        const binding = bindings.transcript({
          field: 'tr.data',
          taskId: TASK,
          runId: upload?.runId ?? '',
          seq: event.seq,
        });
        return JSON.parse(await openEnvelope(stub.keys, binding, event.data));
      }),
  );
}

describe('the context window claude reports', () => {
  const known = {
    used: 50_000,
    window: 1_000_000,
    windowReported: true,
    model: 'fake-model',
  };

  async function again(rigged: Awaited<ReturnType<typeof setup>>, input: string) {
    await rigged.stub.addTask({
      id: TASK,
      status: 'running',
      machine: 'test-machine',
      directoryId: DIR,
      input,
    });
  }

  it('[cli-117] puts the window of the result in the last reading of a first run', async () => {
    const { stub, context, fast } = await setup('#usage #window go');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect((await contexts(stub, 0)).at(-1)).toStrictEqual(known);
  });

  it('[cli-117] a later worker sends the stored window before its own result', async () => {
    const rigged = await setup('#usage #window go');
    const { stub, context, fast } = rigged;
    expect(await runWorker(context, TASK, fast)).toBe(0);
    await again(rigged, '#usage #hold wait');
    const done = runWorker(context, TASK, fast);
    await until(() => (stub.uploads(TASK)[1]?.events.length ?? 0) > 0, 'the upload');
    await until(async () => (await contexts(stub, 1)).length > 0, 'the reading');
    expect(await contexts(stub, 1)).toStrictEqual([known]);
    stub.requestStop(TASK);
    await done;
  });

  it('[cli-117] keeps the stored window after a result that reports none', async () => {
    const rigged = await setup('#usage #window go');
    const { stub, context, fast } = rigged;
    expect(await runWorker(context, TASK, fast)).toBe(0);
    await again(rigged, '#usage go');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect((await contexts(stub, 1)).at(-1)).toStrictEqual(known);
  });

  it('[cli-117] warns when the window cannot be written and still ends the run well', async () => {
    const { stub, context, fast } = await setup('#usage #window go');
    mkdirSync(contextWindowsFile(context.dirs.state), { recursive: true });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    const log = readFileSync(workerLogFile(context, TASK), 'utf8');
    expect(log.match(/WARN the model's context window was not recorded/g)).toHaveLength(1);
    expect((await contexts(stub, 0)).at(-1)).toStrictEqual({
      used: 50_000,
      window: null,
      model: 'fake-model',
    });
  });
});

describe('what the worker passes to the agent', () => {
  it('[cli-072] a user task runs in auto mode and an agent task in dontAsk mode with its lists, marked restricted', async () => {
    const user = await setup('plain');
    expect(await runWorker(user.context, TASK, user.fast)).toBe(0);
    expect(user.args()).toEqual(expect.arrayContaining(['--permission-mode', 'auto']));
    expect(user.entries().find((entry) => entry.kind === 'prompt')?.env).toBe('');

    const restricted = await setup('plain', { agent: 'careful' });
    mkdirSync(restricted.context.dirs.config, { recursive: true });
    writeFileSync(
      path.join(restricted.context.dirs.config, 'config.yaml'),
      [
        'machine: test-machine',
        'dirs:',
        `  - id: ${DIR}`,
        `    path: ${restricted.home}`,
        'agents:',
        '  careful:',
        '    description: careful agent',
        '    tools: [Bash, Read]',
        '    allowedTools: ["Bash(git status:*)"]',
        '    disallowedTools: ["Bash(rm:*)"]',
        '',
      ].join('\n'),
    );
    expect(await runWorker(restricted.context, TASK, restricted.fast)).toBe(0);
    const args = restricted.args();
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('user');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('Bash(git status:*)');
    expect(restricted.entries().find((entry) => entry.kind === 'prompt')?.env).toBe('1');
    expect(existsSync(path.join(restricted.context.dirs.run, `${TASK}.agents`))).toBe(false);
  });

  it('[cli-072] a task that names an agent this machine does not define is failed instead of started', async () => {
    const { stub, context, fast, entries } = await setup('plain', { agent: 'ghost' });
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(entries()).toHaveLength(0);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain('agent ghost');
  });

  it('[cli-071] puts the CLI directory first on the path of the agent so its board is this one', async () => {
    expect(boardFirst(['/usr/bin/node', '/opt/rumo/rumo'], '/usr/bin')).toBe('/opt/rumo:/usr/bin');
    expect(boardFirst(['/usr/bin/node', '/opt/rumo/main.js'], '/usr/bin')).toBe('/usr/bin');
    expect(boardFirst(['rumo'], undefined)).toBe('');
  });
});

describe('resuming and forking', () => {
  it('[cli-076] resumes a session this machine recorded, with what the user wrote since', async () => {
    const { stub, context, fast, args, entries } = await setup('first prompt');
    createSessionStore(context.dirs.state).record(TASK, SESSION);
    stub.patch(TASK, { sessionId: SESSION, next: 'resume' });
    await stub.addNote(TASK, { author: 'agent', kind: 'comment', text: 'a question' });
    await stub.addNote(TASK, { author: 'user', kind: 'comment', text: 'use the second option' });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(args().slice(args().indexOf('--resume'), args().indexOf('--resume') + 2)).toEqual([
      '--resume',
      SESSION,
    ]);
    expect(args()).not.toContain('--session-id');
    expect(String(entries().find((entry) => entry.kind === 'prompt')?.text)).toBe(
      `The user replied on task ${TASK}:\n\nuse the second option\n\nContinue the task with this.`,
    );
    expect(stub.bodies('update-task').some((body) => body.next === 'fresh')).toBe(true);
  });

  it('[cli-076] refuses to resume a session this machine did not record', async () => {
    const { stub, context, fast, entries } = await setup('first prompt');
    stub.patch(TASK, { sessionId: SESSION, next: 'resume' });
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(entries()).toHaveLength(0);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain('did not record');
  });

  it('[cli-076] a fork continues a copy of the parent session recorded on this machine', async () => {
    const { stub, context, fast, args } = await setup('fork prompt', { forkOf: 'parentAA' });
    await stub.addTask({
      id: 'parentAA',
      status: 'needs-me',
      machine: 'test-machine',
      sessionId: SESSION,
    });
    createSessionStore(context.dirs.state).record('parentAA', SESSION);
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(args()).toEqual(expect.arrayContaining(['--resume', SESSION, '--fork-session']));
    expect(args()[args().indexOf('--session-id') + 1]).not.toBe(SESSION);
    expect(stub.tasks.get(TASK)?.sessionId).toBe(args()[args().indexOf('--session-id') + 1]);
  });

  it('[cli-076] a fork whose parent session is not on this machine is not started', async () => {
    const { stub, context, fast, entries } = await setup('fork prompt', { forkOf: 'parentAA' });
    await stub.addTask({
      id: 'parentAA',
      status: 'needs-me',
      machine: 'elsewhere',
      sessionId: SESSION,
    });
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(entries()).toHaveLength(0);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain(
      'forked from task parentAA',
    );
  });

  it('[cli-166] a fork whose parent runs on another engine is not started', async () => {
    const { stub, context, fast, entries } = await setup('fork prompt', { forkOf: 'parentAA' });
    await stub.addTask({
      id: 'parentAA',
      status: 'needs-me',
      machine: 'test-machine',
      sessionId: SESSION,
      engine: 'codex',
    });
    createSessionStore(context.dirs.state).record('parentAA', SESSION);
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(entries()).toHaveLength(0);
    expect(stub.bodies('get-task').find((body) => body.id === 'parentAA')).toMatchObject({
      withEngine: true,
    });
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain(
      'which runs on codex while this task runs on claude',
    );
  });

  it('[cli-166] a fork with a session of its own still starts on its parent engine after a refused change', async () => {
    const { rigged, stub, context, fast, args } = await setup('fork prompt', {
      forkOf: 'parentAA',
    });
    await stub.addTask({ id: 'parentAA', status: 'needs-me', machine: 'test-machine' });
    createSessionStore(context.dirs.state).record(TASK, SESSION);
    stub.patch(TASK, { status: 'needs-me', sessionId: SESSION, next: 'resume' });
    expect(await rigged.cli.run('task', TASK, 'set', 'engine', 'codex', '--drop-session')).toBe(2);
    expect(rigged.cli.stderr()).toContain("a fork runs on its parent's engine");
    expect(stub.bodies('configure-task')).toEqual([]);
    stub.patch(TASK, { status: 'running' });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(args().slice(args().indexOf('--resume'), args().indexOf('--resume') + 2)).toEqual([
      '--resume',
      SESSION,
    ]);
  });
});

describe('watch events and worktrees of a run', () => {
  it('[cli-064] hands a running agent the watch events left for its task and removes their files', async () => {
    const { context, entries, fast } = await setup('#hold wait');
    const store = new WatchStore(context.dirs.state);
    const done = runWorker(context, TASK, fast);
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    store.writeEvent({
      id: 'ev1',
      task: TASK,
      name: 'ci',
      at: new Date().toISOString(),
      kind: 'event',
      text: 'build green',
    });
    await until(() => entries().some((entry) => entry.kind === 'later'), 'the event');
    expect(String(entries().find((entry) => entry.kind === 'later')?.text)).toContain(
      'build green',
    );
    await until(() => store.events(TASK).length === 0, 'the file to go');
    createRunRecords(context.dirs.run).requestPause(TASK, new Date());
    await done;
  });

  async function woken(mode: 'fresh' | 'resume') {
    const rigged = await setup('#hold wait');
    const { stub, context } = rigged;
    if (mode === 'resume') {
      createSessionStore(context.dirs.state).record(TASK, SESSION);
      stub.patch(TASK, { sessionId: SESSION, next: 'resume' });
    }
    await stub.addNote(TASK, { author: 'agent', kind: 'comment', text: 'waiting for CI' });
    const note = await stub.addNote(TASK, {
      author: 'system',
      kind: 'event',
      text: 'rumo: watch ci\n\nbuild green',
    });
    const store = new WatchStore(context.dirs.state);
    store.writeEvent({
      id: note.id,
      task: TASK,
      name: 'ci',
      at: new Date().toISOString(),
      kind: 'event',
      text: 'build green',
    });
    return { ...rigged, store };
  }

  const handedEvents = (entries: () => Entry[]): number =>
    entries().filter((entry) => String(entry.text).includes('build green')).length;

  it('[cli-134] a resumed run hands an event its prompt carries once and removes the file', async () => {
    const { context, entries, fast, store } = await woken('resume');
    const done = runWorker(context, TASK, fast);
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    await until(() => store.events(TASK).length === 0, 'the file to go');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(handedEvents(entries)).toBe(1);
    createRunRecords(context.dirs.run).requestPause(TASK, new Date());
    await done;
  });

  it('[cli-134] a fresh run still gets an event from its file', async () => {
    const { context, entries, fast, store } = await woken('fresh');
    const done = runWorker(context, TASK, fast);
    await until(
      () => entries().some((entry) => entry.kind === 'later' && handedEvents(() => [entry]) === 1),
      'the event',
    );
    await until(() => store.events(TASK).length === 0, 'the file to go');
    createRunRecords(context.dirs.run).requestPause(TASK, new Date());
    await done;
  });

  it('[cli-081] locks the linked worktree the task runs in and unlocks it when the task is done', async () => {
    const calls: string[][] = [];
    const worktree = tmpDir();
    const gitDir = path.join(tmpDir(), 'gitdir');
    mkdirSync(gitDir, { recursive: true });
    const { stub, context, fast, home, entries } = await setup('quick #move-done', {});
    stub.patch(TASK, { autoDone: true });
    const exec = (file: string, args: readonly string[]) => {
      calls.push([file, ...args]);
      if (args[0] === 'rev-parse')
        return { code: 0, stdout: `${worktree}\n${gitDir}\n${path.join(home, 'common')}\n` };
      if (args[1] === 'lock') {
        writeFileSync(path.join(gitDir, 'locked'), args[3] ?? '');
        return { code: 0, stdout: '' };
      }
      if (args[1] === 'unlock') {
        writeFileSync(path.join(gitDir, 'locked'), '');
        return { code: 0, stdout: '' };
      }
      return { code: 0, stdout: '' };
    };
    const rt = {
      ...context.rt,
      exec: (file: string, args: readonly string[]) => Promise.resolve(exec(file, args)),
    };
    const finished = runWorker({ ...context, rt }, TASK, fast);
    await agentMovesTask(stub, context, entries, 'done');
    expect(await finished).toBe(0);
    expect(calls.some((call) => call[2] === 'lock' && call.includes('rumo task taskAAAA'))).toBe(
      true,
    );
    expect(stub.tasks.get(TASK)?.status).toBe('done');
    expect(calls.some((call) => call[2] === 'unlock')).toBe(true);
  });
});

describe('the tick around the workers', () => {
  it('[cli-081] unlocks the worktrees of a task that is done and forgets them', async () => {
    const { stub, cli } = await rig({ env: PROCESS });
    await stub.addTask({ id: 'taskDDDD', status: 'done', machine: 'test-machine' });
    const state = buildContext(cli.test.rt, {}).dirs.state;
    const locks = path.join(state, 'worktree-locks');
    mkdirSync(locks, { recursive: true });
    writeFileSync(path.join(locks, 'taskDDDD.json'), JSON.stringify(['/gone/worktree']));
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain('UNLOCK taskDDDD');
    expect(existsSync(path.join(locks, 'taskDDDD.json'))).toBe(false);
  });

  it('[cli-070] stops looking up pull requests once the time budget of the refresh is spent', async () => {
    const lookups: string[] = [];
    const { cli } = await rig({
      env: PROCESS,
      exec: async (file, args) => {
        if (file === 'gh') lookups.push(args[2] ?? '');
        await new Promise((resolve) => setTimeout(resolve, 60));
        return { code: 0, stdout: 'OPEN\n' };
      },
    });
    const bin = tmpDir();
    writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
    const ctx = buildContext(cli.test.rt, {});
    const { refreshPrStatesIfDue } = await import('../src/dispatch/pr-refresh.js');
    const tasks = ['1', '2', '3'].map(
      (number) =>
        ({
          id: `pr${number}`,
          input: null,
          wire: { closed: false, status: 'todo', promptPrState: null },
          prs: [
            {
              id: `p${number}`,
              url: `https://github.com/acme/widgets/pull/${number}`,
              state: null,
            },
          ],
        }) as never,
    );
    const log: string[] = [];
    const s = { command: () => Promise.resolve(null) } as never;
    const rt = { ...ctx.rt, env: { ...ctx.rt.env, PATH: bin } };
    await refreshPrStatesIfDue(
      {
        rt,
        stateDir: ctx.dirs.state,
        now: new Date(),
        dryRun: false,
        log: (line) => log.push(line),
        budgetMs: 100,
      },
      s,
      () => Promise.resolve(tasks),
    );
    expect(lookups.length).toBeGreaterThan(0);
    expect(lookups.length).toBeLessThan(3);
    expect(log.some((line) => line.includes('time budget'))).toBe(true);
  });
});

describe('a run that ends with open watches', () => {
  const NOW = Date.now();
  const timer = (deadlineMs: number, name = 'timer'): WatchDef => ({
    id: `w-${name}`,
    name,
    task: TASK,
    createdAt: new Date(NOW).toISOString(),
    deadline: new Date(NOW + deadlineMs).toISOString(),
    everyMs: 30_000,
    source: { kind: 'timer' },
  });
  const statusUpdates = (stub: ApiStub) =>
    stub.bodies('update-task').filter((body) => 'status' in body);

  it.each([false, true])(
    '[cli-113] parks the task in waiting on the earliest deadline, with auto-done %s',
    async (autoDone) => {
      const { stub, context, fast } = await setup('hello');
      stub.patch(TASK, { autoDone });
      const deadline = timer(10 * 60_000);
      new WatchStore(context.dirs.state).write(deadline);
      expect(await runWorker(context, TASK, fast)).toBe(0);
      const waits = stub.bodies('wait');
      expect(waits).toHaveLength(1);
      expect(waits[0]).toMatchObject({
        id: TASK,
        run: 'runAAAAAAAAAAAAAA',
        check: false,
        wakeAt: new Date(Date.parse(deadline.deadline) + 2 * 60_000).toISOString(),
      });
      expect(statusUpdates(stub)).toHaveLength(0);
      expect(stub.tasks.get(TASK)?.status).toBe('waiting');
      expect(await systemNotes(stub)).toEqual([]);
      const note = stub.notes.get(TASK)?.at(-1);
      expect(await plain(stub, String(note?.body), 'agent', 'comment')).toMatch(
        /^Waiting for watches: "timer" \(until .+\)\.$/,
      );
    },
  );

  it('[cli-113] leaves a task the agent moved itself alone even with a watch open', async () => {
    const { stub, context, fast } = await setup('hello');
    new WatchStore(context.dirs.state).write(timer(10 * 60_000));
    const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, options) => {
      const child = fast.startClaude!(args, options);
      child.once('exit', () => stub.patch(TASK, { status: 'needs-me' }));
      return child;
    };
    expect(await runWorker(context, TASK, { ...fast, startClaude })).toBe(0);
    expect(stub.bodies('wait')).toHaveLength(0);
    expect(statusUpdates(stub)).toHaveLength(0);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-113] parks on a watch event that arrived after the last delivery when no watch is left', async () => {
    const { stub, context, fast } = await setup('hello');
    const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, options) => {
      const child = fast.startClaude!(args, options);
      child.once('exit', () => {
        new WatchStore(context.dirs.state).writeEvent({
          id: 'ev1',
          task: TASK,
          name: 'ci',
          at: new Date().toISOString(),
          kind: 'event',
          text: 'build green',
        });
      });
      return child;
    };
    expect(await runWorker(context, TASK, { ...fast, startClaude })).toBe(0);
    expect(stub.bodies('wait')).toHaveLength(1);
    const note = stub.notes.get(TASK)?.at(-1);
    expect(await plain(stub, String(note?.body), 'agent', 'comment')).toBe(
      'Waiting for a watch event.',
    );
  });

  it('[cli-113] ends as before when the task has no watches', async () => {
    const { stub, context, fast } = await setup('hello');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(stub.bodies('wait')).toHaveLength(0);
    expect(statusUpdates(stub)).toMatchObject([{ status: 'needs-me' }]);
    expect(await systemNotes(stub)).toEqual([NOT_MARKED_DONE]);
  });

  it('[cli-113] ends as before and warns when the board refuses the wait', async () => {
    const { stub, context, fast } = await setup('hello');
    stub.patch(TASK, { autoDone: false });
    new WatchStore(context.dirs.state).write(timer(10 * 60_000));
    stub.refuse('wait', 409);
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(statusUpdates(stub)).toMatchObject([{ status: 'needs-me' }]);
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(
      'WARN the board did not park the task on its watches',
    );
  });

  it('[cli-113] fails a run that errored even with a watch open', async () => {
    const { stub, context, fast } = await setup('#error');
    new WatchStore(context.dirs.state).write(timer(10 * 60_000));
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(stub.bodies('fail')).toHaveLength(1);
    expect(stub.bodies('wait')).toHaveLength(0);
  });
});

describe('a run that ends while the server is down', () => {
  type Setup = Awaited<ReturnType<typeof setup>>;

  const goingDown = ({ stub, fast }: Setup): WorkerDeps => ({
    ...fast,
    endRetryMs: 20,
    startClaude: (args, options) => {
      stub.takeDown();
      return fast.startClaude!(args, options);
    },
  });

  const sessionOf = ({ context }: Setup): Promise<Session> =>
    openSession({ rt: context.rt, dirs: context.dirs, dryRun: false });

  async function deliver(set: Setup) {
    return deliverKept(
      {
        session: await sessionOf(set),
        outbox: createOutbox(set.context.dirs.state),
        watches: new WatchStore(set.context.dirs.state),
        now: Date.now,
        log: () => undefined,
      },
      TASK,
    );
  }

  async function thread(stub: ApiStub): Promise<string[]> {
    return Promise.all(
      (stub.notes.get(TASK) ?? []).map((note) =>
        plain(stub, note.body, note.author as 'agent' | 'system', note.kind),
      ),
    );
  }

  it('[cli-146] keeps the reply and the end, and delivers them once the server is back', async () => {
    const set = await setup('hello');
    const { stub, context } = set;
    expect(await runWorker(context, TASK, goingDown(set))).toBe(0);
    const log = readFileSync(workerLogFile(context, TASK), 'utf8');
    expect(log).toContain(`KEPT 2 message(s) for ${TASK}: sent when the server answers`);
    expect(log).toContain(`ENDED ${TASK} ok`);
    expect(stub.tasks.get(TASK)?.status).toBe('running');

    stub.bringUp();
    expect(await deliver(set)).toMatchObject({ left: 0, end: 'sent' });
    expect(await thread(stub)).toEqual(['done', NOT_MARKED_DONE]);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(createOutbox(context.dirs.state).tasks()).toEqual([]);
  });

  it('[cli-146] sends a reply whose answer was lost again under the same note id', async () => {
    const { stub, context, fast } = await setup('hello');
    stub.patch(TASK, { autoDone: false });
    stub.loseAnswerOnce('add-note');
    expect(await runWorker(context, TASK, { ...fast, endRetryMs: 20 })).toBe(0);
    const sent = stub.bodies('add-note');
    expect(sent).toHaveLength(2);
    expect(sent[1]?.noteId).toBe(sent[0]?.noteId);
    expect(await thread(stub)).toEqual(['done']);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-146] delivers a reply that failed in its turn before the later one and the end', async () => {
    const { stub, context, fast } = await setup('#twice');
    stub.failOnce('add-note');
    expect(await runWorker(context, TASK, { ...fast, endRetryMs: 20 })).toBe(0);
    expect(await thread(stub)).toEqual(['first reply', 'second reply', NOT_MARKED_DONE]);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-146] sends what is kept while the agent is still working', async () => {
    const set = await setup('#hold forever');
    const { stub, context, fast } = set;
    const session = await sessionOf(set);
    createOutbox(context.dirs.state).add(TASK, {
      kind: 'note',
      at: new Date().toISOString(),
      noteId: 'kept-reply',
      author: 'agent',
      ...(await sealedNote(session.keys, TASK, 'agent', 'comment', 'from an earlier run')),
    });
    const done = runWorker(context, TASK, fast);
    await until(() => stub.notes.get(TASK)?.length === 1, 'the kept reply');
    stub.requestStop(TASK);
    await done;
    expect(await thread(stub)).toContain('from an earlier run');
  });

  it('[cli-146] writes each reply and the end to disk before anything slow, and sends the end after the transcript', async () => {
    const { stub, context, fast } = await setup('#twice');
    const answerNotes = stub.holdCommand('add-note');
    const storeTranscript = stub.holdCommand('transcript');
    const agents: ReturnType<typeof spawn>[] = [];
    const done = runWorker(context, TASK, {
      ...fast,
      startClaude: (args, options) => {
        const agent = fast.startClaude!(args, options);
        agents.push(agent);
        return agent;
      },
    });
    const outbox = createOutbox(context.dirs.state);
    await until(() => outbox.list(TASK).length === 2, 'both replies on disk');
    agents[0]?.kill('SIGKILL');
    await until(() => outbox.hasEnd(TASK), 'the end on disk');
    answerNotes();
    await until(
      () => outbox.list(TASK).length === 1 && outbox.hasEnd(TASK),
      'only the end to be left',
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stub.tasks.get(TASK)?.status).toBe('running');
    storeTranscript();
    expect(await done).toBe(0);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-146] keeps the files sealed and readable by the user only', async () => {
    const set = await setup('#suggest');
    expect(await runWorker(set.context, TASK, goingDown(set))).toBe(0);
    const folder = path.join(set.context.dirs.state, 'outbox', TASK);
    const files = readdirSync(folder).map((name) => path.join(folder, name));
    expect(files).toHaveLength(2);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toContain('summary');
      expect(content).not.toContain('Go ahead');
      expect(content).not.toContain(NOT_MARKED_DONE);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    expect(statSync(folder).mode & 0o777).toBe(0o700);
  });

  it('[cli-146] keeps the end of a run that could not start', async () => {
    const set = await setup('hello', { agent: 'ghost' });
    const real = await sessionOf(set);
    const session: Session = {
      ...real,
      command: (route, request) =>
        route.path === failRoute.path
          ? Promise.reject(new TransportError('the server is down'))
          : real.command(route, request),
    };
    expect(await runWorker(set.context, TASK, { ...set.fast, session, endRetryMs: 20 })).toBe(1);
    expect(createOutbox(set.context.dirs.state).hasEnd(TASK)).toBe(true);
    expect(await deliver(set)).toMatchObject({ left: 0, end: 'sent' });
    expect(set.stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-146] does not wait for the second try when the machine shuts down', async () => {
    const set = await setup('#hold forever');
    const { stub, context } = set;
    const signals = new EventEmitter();
    const done = runWorker(context, TASK, {
      ...goingDown(set),
      endRetryMs: 60_000,
      signals: signals as NodeJS.Process,
    });
    await until(() => set.entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    createRunFiles(context.dirs.run).requestShutdown(TASK, new Date(Date.now() + 2_000));
    signals.emit('SIGUSR2');
    expect(await done).toBe(0);
    stub.bringUp();
    expect(await deliver(set)).toMatchObject({ left: 0, end: 'sent' });
    expect(stub.tasks.get(TASK)).toMatchObject({ status: 'todo', paused: true });
  });
});

describe('the next run after a late delivery', () => {
  const START = '2026-03-01T10:00:00.000Z';
  const WRITTEN = '2026-03-01T10:05:00.000Z';
  const RESUMED = '2026-03-01T11:00:00.000Z';
  const WORDS = 'use the second option';

  async function endsDown(prompt: string, words: string, watching = false) {
    const set = await setup(prompt);
    const { stub, context, fast } = set;
    stub.patch(TASK, { autoDone: false, runStartedAt: START });
    if (watching) {
      new WatchStore(context.dirs.state).write({
        id: 'w-timer',
        name: 'timer',
        task: TASK,
        createdAt: new Date().toISOString(),
        deadline: new Date(Date.now() + 3_600_000).toISOString(),
        everyMs: 30_000,
        source: { kind: 'timer' },
      });
    }
    await runWorker(context, TASK, {
      ...fast,
      endRetryMs: 20,
      newSessionId: () => SESSION,
      startClaude: (args, options) => {
        stub.takeDown();
        return fast.startClaude!(args, options);
      },
    });
    await stub.addNote(
      TASK,
      { author: 'user', kind: 'comment', text: words },
      { createdAt: WRITTEN },
    );
    stub.bringUp();
    await deliverKept(
      {
        session: await openSession({ rt: context.rt, dirs: context.dirs, dryRun: false }),
        outbox: createOutbox(context.dirs.state),
        watches: new WatchStore(context.dirs.state),
        now: Date.now,
        log: () => undefined,
      },
      TASK,
    );
    return set;
  }

  const resume = ({ stub }: Awaited<ReturnType<typeof setup>>, run: string): void => {
    stub.patch(TASK, {
      status: 'running',
      run,
      runStartedAt: RESUMED,
      sessionId: SESSION,
      next: 'resume',
    });
  };

  const prompts = ({ entries }: Awaited<ReturnType<typeof setup>>): string[] =>
    entries()
      .filter((entry) => entry.kind === 'prompt')
      .map((entry) => String(entry.text));

  it.each([
    { late: 'reply', prompt: 'hello', watching: false },
    { late: 'park note', prompt: '#same', watching: true },
  ])(
    '[cli-101] hands over what the owner wrote before a late $late',
    async ({ prompt, watching }) => {
      const set = await endsDown(prompt, WORDS, watching);
      resume(set, 'runBBBBBBBBBBBBBB');
      expect(await runWorker(set.context, TASK, set.fast)).toBe(0);
      expect(prompts(set).at(-1)).toContain(WORDS);
    },
  );

  it('[cli-101] still has the words after a run that never took its prompt in', async () => {
    const set = await endsDown('hello', `${WORDS} #unread`);
    for (const [index, run] of ['runBBBBBBBBBBBBBB', 'runCCCCCCCCCCCCCC'].entries()) {
      resume(set, run);
      const done = runWorker(set.context, TASK, set.fast);
      await until(() => prompts(set).length === index + 2, 'the prompt');
      set.stub.requestStop(TASK);
      await done;
    }
    expect(prompts(set).at(-1)).toContain(WORDS);
  });
});

describe('an outbox that cannot be written', () => {
  async function unwritable(options: Parameters<typeof setup>[1] = {}) {
    const set = await setup('hello', options);
    mkdirSync(set.context.dirs.state, { recursive: true });
    writeFileSync(path.join(set.context.dirs.state, 'outbox'), '');
    const log = (): string => readFileSync(workerLogFile(set.context, TASK), 'utf8');
    return { ...set, log };
  }
  const WARNING = 'WARN the message could not be kept on disk';

  it('[cli-146] sends the reply and then the end from memory', async () => {
    const { stub, context, fast, log } = await unwritable();
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(await agentReplies(stub)).toEqual(['done']);
    expect(stub.commands().indexOf('add-note')).toBeLessThan(
      stub.commands().lastIndexOf('update-task'),
    );
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(log().split(WARNING)).toHaveLength(2);
  });

  it('[cli-146] reports why a run could not start', async () => {
    const { stub, context, fast, log } = await unwritable({ agent: 'ghost' });
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(stub.bodies('fail')).toHaveLength(1);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(log()).toContain(WARNING);
  });

  it('[cli-146] says what is lost when the server does not answer either', async () => {
    const { stub, context, fast, log } = await unwritable();
    await runWorker(context, TASK, {
      ...fast,
      endRetryMs: 20,
      startClaude: (args, options) => {
        stub.takeDown();
        return fast.startClaude!(args, options);
      },
    });
    expect(log()).toContain(`WARN 2 message(s) for ${TASK} lost`);
    expect(log()).not.toContain(`KEPT `);
  });
});

describe('an end the board refuses', () => {
  it('[cli-146] fails the run and keeps nothing', async () => {
    const { stub, context, fast } = await setup('hello');
    stub.refuse('update-task', 409);
    expect(await runWorker(context, TASK, fast)).toBe(1);
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(`ENDED ${TASK} failed`);
    expect(createOutbox(context.dirs.state).tasks()).toEqual([]);
  });
});

describe('an end that is delivered late', () => {
  const RUN = 'runAAAAAAAAAAAAAA';
  const AT = '2026-01-01T00:00:00.000Z';

  async function keeping(how: KeptEnd['how']) {
    const set = await setup('hello');
    const session = await openSession({
      rt: set.context.rt,
      dirs: set.context.dirs,
      dryRun: false,
    });
    const outbox = createOutbox(set.context.dirs.state);
    const reply: KeptNote = {
      kind: 'note',
      at: AT,
      noteId: 'reply-1',
      author: 'agent',
      ...(await sealedNote(session.keys, TASK, 'agent', 'comment', 'the reply')),
    };
    outbox.add(TASK, reply);
    const report = await sealedNote(session.keys, TASK, 'system', 'event', 'why it ended');
    const notDone = {
      ...(await sealedNote(session.keys, TASK, 'system', 'comment', NOT_MARKED_DONE)),
      noteId: 'not-done-1',
    };
    outbox.add(
      TASK,
      how === 'finish'
        ? { kind: 'end', at: AT, run: RUN, how, notDone }
        : { kind: 'end', at: AT, run: RUN, how, report },
    );
    const watches = new WatchStore(set.context.dirs.state);
    const deliver = () =>
      deliverKept({ session, outbox, watches, now: Date.now, log: () => undefined }, TASK);
    return { ...set, outbox, watches, deliver };
  }

  it.each([
    { how: 'fail', task: { status: 'needs-me' } },
    { how: 'pause', task: { status: 'todo', paused: true } },
    { how: 'stopped', task: { status: 'needs-me' } },
    { how: 'finish', task: { status: 'needs-me' } },
  ] as const)('[cli-146] reports a late $how', async ({ how, task }) => {
    const { stub, outbox, deliver } = await keeping(how);
    expect(await deliver()).toMatchObject({ left: 0, end: 'sent' });
    expect(stub.tasks.get(TASK)).toMatchObject(task);
    expect(stub.notes.get(TASK)?.[0]?.id).toBe('reply-1');
    expect(outbox.tasks()).toEqual([]);
  });

  it('[cli-146] keeps everything when the server answers 412', async () => {
    const { stub, outbox, deliver } = await keeping('finish');
    stub.refuse('add-note', 412);
    expect(await deliver()).toMatchObject({ left: 2 });
    expect(outbox.list(TASK)).toHaveLength(2);
  });

  it('[cli-146] goes on to the end when a sent reply cannot be removed', async () => {
    const { context, stub, outbox, watches } = await keeping('finish');
    const lines: string[] = [];
    const delivered = await deliverKept(
      {
        session: await openSession({ rt: context.rt, dirs: context.dirs, dryRun: false }),
        outbox: {
          list: (task) => outbox.list(task),
          remove: () => {
            throw new Error('EACCES');
          },
        },
        watches,
        now: Date.now,
        log: (line) => lines.push(line),
      },
      TASK,
    );
    expect(delivered).toMatchObject({ left: 0, end: 'sent' });
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(lines.join('\n')).toContain('could not be removed: EACCES');
  });

  it('[cli-146] parks on a watch whose deadline passed while the server was down', async () => {
    const { stub, watches, deliver } = await keeping('finish');
    watches.write({
      id: 'w-timer',
      name: 'timer',
      task: TASK,
      createdAt: AT,
      deadline: new Date(Date.now() - 60_000).toISOString(),
      everyMs: 30_000,
      source: { kind: 'timer' },
    });
    expect(await deliver()).toMatchObject({ left: 0, end: 'sent' });
    expect(stub.tasks.get(TASK)?.status).toBe('waiting');
    expect(Date.parse(String(stub.bodies('wait')[0]?.wakeAt))).toBeGreaterThan(Date.now());
  });

  it.each([
    { moved: 'to done', change: { status: 'done' }, replies: ['reply-1'] },
    { moved: 'to closed', change: { closed: true }, replies: ['reply-1'] },
    { moved: 'to a later run', change: { run: 'runBBBBBBBBBBBBBB' }, replies: ['reply-1'] },
    { moved: 'away for good', change: null, replies: [] },
  ] as const)(
    '[cli-146] drops the end of a task the board moved $moved',
    async ({ change, replies }) => {
      const { stub, outbox, deliver } = await keeping('finish');
      if (change === null) stub.tasks.delete(TASK);
      else stub.patch(TASK, change);
      expect(await deliver()).toMatchObject({ left: 0, end: 'superseded' });
      expect((stub.notes.get(TASK) ?? []).map((note) => note.id)).toEqual(replies);
      expect(stub.commands()).not.toContain('update-task');
      expect(outbox.tasks()).toEqual([]);
    },
  );
});

describe('where a resume starts', () => {
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', ...args], {
      cwd,
      encoding: 'utf8',
    });

  const prompts = (entries: () => Entry[]): Entry[] =>
    entries().filter((entry) => entry.kind === 'prompt');

  const endingIn = (fast: WorkerDeps, run: string, dir: string) => {
    const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, options) => {
      createRunRecords(run).writeCwd(TASK, dir);
      return fast.startClaude!(args, options);
    };
    return { ...fast, startClaude };
  };

  const resumeNext = (stub: ApiStub) => {
    stub.patch(TASK, { status: 'running', run: 'runBBBBBBBBBBBBBB', next: 'resume' });
  };

  it('[cli-115] starts a resume in the worktree the session ended in, with the listed directory as the start directory', async () => {
    const { stub, context: base, fast, home, entries } = await setup('first');
    const context = { ...base, rt: { ...base.rt, exec: execFileText } };
    git(home, 'init', '-q', '-b', 'main');
    git(home, 'commit', '-q', '--allow-empty', '-m', 'first');
    const worktree = path.join(home, '.claude-wt');
    git(home, 'worktree', 'add', '-q', '-b', 'topic', worktree);
    const locks = createWorktreeLocks(context.dirs.state, execFileText);

    await locks.hold(TASK, worktree);
    const first = endingIn(fast, context.dirs.run, worktree);
    stub.patch(TASK, { autoDone: false });
    expect(await runWorker(context, TASK, first)).toBe(0);
    const root = realpathSync(worktree);
    expect(
      JSON.parse(
        readFileSync(path.join(context.dirs.state, 'worktree-locks', `${TASK}.json`), 'utf8'),
      ),
    ).toEqual([root]);
    expect(git(home, 'worktree', 'list', '--porcelain')).toContain('locked');

    resumeNext(stub);
    expect(await runWorker(context, TASK, fast)).toBe(0);
    const [, resumed] = prompts(entries);
    expect(resumed?.cwd).toBe(root);
    expect(resumed?.startDir).toBe(home);
    const log = readFileSync(workerLogFile(context, TASK), 'utf8');
    expect(log).toContain(`the session ended in ${worktree}`);
    expect(log).toContain(`STARTED ${TASK} in ${worktree} (resume, session`);
  });

  it('[cli-115] starts a fresh run and a fork in the listed directory whatever was recorded', async () => {
    const { stub, context, fast, home, entries } = await setup('first');
    const worktree = path.join(home, 'wt');
    mkdirSync(worktree);
    createEndedInStore(context.dirs.state).record(TASK, SESSION, worktree);
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(prompts(entries)[0]?.cwd).toBe(realpathSync(home));

    await stub.addTask({
      id: 'taskBBBB',
      status: 'running',
      machine: 'test-machine',
      directoryId: DIR,
      input: 'fork',
      forkOf: TASK,
    });
    stub.patch('taskBBBB', { run: 'runCCCCCCCCCCCCCC', autoDone: true });
    const parent = stub.tasks.get(TASK)?.sessionId ?? '';
    createEndedInStore(context.dirs.state).record(TASK, parent, worktree);
    expect(await runWorker(context, 'taskBBBB', fast)).toBe(0);
    expect(prompts(entries)[1]?.cwd).toBe(realpathSync(home));
    expect(prompts(entries)[1]?.startDir).toBe(home);
  });

  it('[cli-115] starts the resume in the listed directory and logs it when the recorded one is gone', async () => {
    const { stub, context, fast, home, entries } = await setup('first');
    const gone = path.join(home, 'gone');
    createSessionStore(context.dirs.state).record(TASK, SESSION);
    createEndedInStore(context.dirs.state).record(TASK, SESSION, gone);
    stub.patch(TASK, { sessionId: SESSION, next: 'resume' });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(prompts(entries)[0]?.cwd).toBe(realpathSync(home));
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(
      `the session ended in ${gone}, which is gone or not listed; the resume starts in ${home}`,
    );
  });

  it('[cli-116] tells the board when the session ended outside every listed directory, and the resume starts in the listed one', async () => {
    const { stub, context, fast, home, entries } = await setup('first');
    const outside = tmpDir();
    stub.patch(TASK, { autoDone: false });
    expect(await runWorker(context, TASK, endingIn(fast, context.dirs.run, outside))).toBe(0);
    const notes = await Promise.all(
      stub
        .bodies('add-note')
        .filter((body) => body.author === 'system')
        .map((body) => plain(stub, String(body.body), 'system', 'comment')),
    );
    expect(notes).toEqual([
      `The agent ended in ${outside}, which is not a listed directory on test-machine. The next resume starts in ${home}.`,
    ]);
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(
      `the session ended in ${outside}, not a listed directory; the next resume starts in ${home}`,
    );

    resumeNext(stub);
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(prompts(entries)[1]?.cwd).toBe(realpathSync(home));
  });
});

describe('a run on an engine that picks its own session id', () => {
  const REPORTED = '44444444-4444-4444-8444-444444444444';

  it('[cli-152] records the session id the engine reports after it started and still sends the prompt', async () => {
    const { stub, context, fast } = await setup('first');
    const sent: string[] = [];
    const engine: Engine = {
      value: 'fake',
      labels: { name: 'Fake', program: 'fake', session: 'Fake session' },
      usage: null,
      probe: async () => ({ installed: true, version: null }),
      newSessionId: () => null,
      failureReason: () => 'failed',
      attachCommand: () => ({ refused: 'not attachable' }),
      skillRoots: () => ({ user: '/fake', project: (directory) => `${directory}/.fake` }),
      prepare: () => ({
        cleanup: () => undefined,
        start: (onEvent) => {
          let ended!: (outcome: { code: number | null; spawnError: Error | null }) => void;
          const exited = new Promise<{ code: number | null; spawnError: Error | null }>(
            (resolve) => {
              ended = resolve;
            },
          );
          return {
            processGroup: undefined,
            exited,
            drained: Promise.resolve(),
            channel: {
              open: true,
              send: (text) => {
                sent.push(text);
                setTimeout(() => {
                  onEvent({ kind: 'session', id: REPORTED });
                  onEvent({ kind: 'turn-ended', text: 'done', isError: false });
                }, 0);
                return true;
              },
              closeInput: () => {
                ended({ code: 0, spawnError: null });
              },
              stop: () => undefined,
              killGroup: () => undefined,
            },
          };
        },
      }),
    };
    expect(await runWorker(context, TASK, { ...fast, engine })).toBe(0);
    const updates = stub.bodies('update-task');
    expect(updates[0]).toMatchObject({ next: 'fresh' });
    expect(updates[0]).not.toHaveProperty('sessionId');
    expect(updates.some((body) => body.sessionId === REPORTED)).toBe(true);
    expect(createSessionStore(context.dirs.state).has(TASK, REPORTED)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('first');
  });
});

describe('a run on Codex', () => {
  const CODER = [
    'agents:',
    '  coder:',
    '    description: writes code',
    '    tools: [Bash, Edit]',
    '    prompt: You write code.',
    '    engine: codex',
    '',
  ].join('\n');
  const SHORT = { closeGraceMs: 50, interruptGraceMs: 50 };

  const handshake: FakeScenario['answers'] = {
    initialize: { result: { userAgent: 'fake' } },
    'thread/start': { result: { thread: { id: CODEX_THREAD }, model: 'gpt-fake' } },
    'thread/resume': { result: { thread: { id: SESSION }, model: 'gpt-fake' } },
    'turn/start': { result: { turn: { id: CODEX_TURN } } },
    'turn/steer': { result: { turnId: CODEX_TURN } },
  };

  const finishes = [
    turnStarted(),
    itemStarted(commandStarted('call/1', 'ls')),
    itemCompleted(commandCompleted('call/1', 'ls', 'listing')),
    itemStarted(fileChange('patch-1', 'inProgress')),
    itemCompleted(fileChange('patch-1', 'completed')),
    itemCompleted(agentMessage('msg-1', 'all done')),
    turnCompleted('completed'),
  ];

  async function onCodex(
    scenario: FakeScenario,
    options: {
      prompt?: string;
      config?: string;
      agent?: string;
      forkOf?: string;
      env?: Record<string, string>;
    } = {},
  ) {
    const bin = tmpDir();
    writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\n', { mode: 0o755 });
    const made = await setup(options.prompt ?? 'hello', {
      env: { PATH: bin, ...options.env },
      ...(options.config === undefined ? {} : { config: options.config }),
      ...(options.agent === undefined ? {} : { agent: options.agent }),
      ...(options.forkOf === undefined ? {} : { forkOf: options.forkOf }),
    });
    if (options.agent === undefined) made.stub.patch(TASK, { engine: 'codex' });
    const files = tmpDir();
    const scenarioFile = path.join(files, 'scenario.json');
    const logFile = path.join(files, 'requests.jsonl');
    writeScenario(scenarioFile, scenario);
    const starter = fakeCodexStarter(scenarioFile, logFile);
    const engine = createCodexEngine(engineHost(made.context, starter), SHORT);
    const requests = (method?: string): Record<string, unknown>[] =>
      readFakeLog(logFile).filter((entry) => method === undefined || entry.method === method);
    return {
      ...made,
      engine,
      requests,
      logFile,
      deps: { ...made.fast, engine } satisfies WorkerDeps,
    };
  }

  it('[cli-181] runs a fresh task of a Codex agent: the thread id reaches the board and the transcript, tools show as tool use and result, and the reply is posted', async () => {
    const { stub, context, deps, requests } = await onCodex(
      { answers: handshake, then: { 'turn/start': finishes } },
      { config: CODER, agent: 'coder' },
    );
    stub.patch(TASK, { autoDone: false });
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(requests().map((entry) => entry.method)).toEqual([
      'initialize',
      'initialized',
      'thread/start',
      'turn/start',
    ]);
    expect(requests('thread/start')[0]?.params).toMatchObject({
      developerInstructions: expect.stringMatching(/^You write code\.\n\n/),
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
    });
    expect(requests('turn/start')[0]?.params).toMatchObject({
      threadId: CODEX_THREAD,
      sandboxPolicy: { type: 'workspaceWrite' },
      input: [{ type: 'text', text: expect.stringContaining('hello') }],
    });
    expect(stub.bodies('update-task').some((body) => body.sessionId === CODEX_THREAD)).toBe(true);
    expect(createSessionStore(context.dirs.state).has(TASK, CODEX_THREAD)).toBe(true);
    expect(await agentReplies(stub)).toEqual(['all done']);
    const [run] = stub.uploads(TASK);
    expect(run?.sessionId).toBe(CODEX_THREAD);
    expect(run?.events.map((event) => event.kind)).toEqual([
      'tool_use',
      'tool_result',
      'tool_use',
      'tool_result',
      'text',
      'result',
    ]);
    const open = async (field: 'tr.data' | 'tr.output', seq: number, value: string) =>
      openEnvelope(
        stub.keys,
        bindings.transcript({ field, taskId: TASK, runId: run?.runId ?? '', seq }),
        value,
      );
    expect(JSON.parse(await open('tr.data', 0, run?.events[0]?.data ?? ''))).toMatchObject({
      id: 'call_1',
      name: 'Bash',
      input: { command: 'ls' },
    });
    expect(await open('tr.output', 1, run?.events[1]?.output ?? '')).toBe('listing');
    expect(await open('tr.output', 3, run?.events[3]?.output ?? '')).toBe(
      'update src/a.ts\nadd src/b.ts',
    );
  });

  it('[cli-194] a command the agent rules refuse is stopped by the real hook, and reaches the transcript as declined', async () => {
    const rumo = path.join(tmpDir(), 'rumo');
    await bundle(rumo);
    const refusing = CODER.replace(
      '    engine: codex',
      '    engine: codex\n    disallowedTools: ["Bash(rm:*)"]',
    );
    const command = 'ls && rm -rf build';
    const { stub, context, deps, logFile } = await onCodex(
      {
        answers: handshake,
        then: {
          'turn/start': [
            turnStarted(),
            itemStarted(commandStarted('call/1', command)),
            {
              hook: {
                payload: {
                  hook_event_name: 'PreToolUse',
                  tool_name: 'Bash',
                  tool_input: { command },
                },
                denied: [
                  itemCompleted({
                    ...commandCompleted('call/1', command, '', 1, 'declined'),
                    aggregatedOutput: null,
                    exitCode: null,
                  }),
                ],
                allowed: [itemCompleted(commandCompleted('call/1', command, 'ran'))],
              },
            },
            itemCompleted(agentMessage('msg-1', 'I could not remove it')),
            turnCompleted('completed'),
          ],
        },
      },
      { config: refusing, agent: 'coder' },
    );
    stub.patch(TASK, { autoDone: false });
    const through = { ...context, rt: { ...context.rt, self: [process.execPath, rumo] } };
    expect(await runWorker(through, TASK, deps)).toBe(0);
    const hook = readFakeLog(logFile).find((entry) => 'hook' in entry);
    expect(hook).toMatchObject({ hook: { status: 0 } });
    expect(JSON.parse((hook?.hook as { stdout: string }).stdout)).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: 'deny',
        permissionDecisionReason: "refused by agent coder's rule Bash(rm:*)",
      },
    });
    const [run] = stub.uploads(TASK);
    expect(run?.events.map((event) => event.kind)).toEqual([
      'tool_use',
      'tool_result',
      'text',
      'result',
    ]);
    const output = await openEnvelope(
      stub.keys,
      bindings.transcript({ field: 'tr.output', taskId: TASK, runId: run?.runId ?? '', seq: 1 }),
      run?.events[1]?.output ?? '',
    );
    expect(output).toBe('declined');
  }, 60_000);

  it('[cli-181] a notification in a shape the CLI cannot read is logged and skipped, and the run goes on to its reply', async () => {
    const { stub, context, deps } = await onCodex({
      answers: handshake,
      then: { 'turn/start': [codexMessage('item/started', {}), ...finishes] },
    });
    stub.patch(TASK, { autoDone: false });
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(await agentReplies(stub)).toEqual(['all done']);
  });

  it('[cli-181] a turn/completed in a shape the CLI cannot read still ends the turn, as a failure naming the shape', async () => {
    const { stub, context, deps } = await onCodex({
      answers: handshake,
      then: {
        'turn/start': [turnStarted(), codexMessage('turn/completed', { threadId: CODEX_THREAD })],
      },
    });
    expect(await runWorker(context, TASK, deps)).toBe(1);
    expect(await agentReplies(stub)).toEqual([]);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain(
      'the app-server sent turn/completed in a shape this CLI cannot read',
    );
  });

  it('[cli-226] a run whose effort the chosen model does not list sends no effort and logs that the default applies', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: handshake,
      then: { 'turn/start': finishes },
    });
    mkdirSync(context.dirs.state, { recursive: true });
    writeFileSync(
      probesFile(context.dirs.state),
      JSON.stringify([
        {
          id: 'codex',
          version: '0.180.0',
          supported: true,
          models: [{ id: 'gpt-x', name: 'GPT X', efforts: ['low'], default: true }],
        },
      ]),
    );
    stub.patch(TASK, { effort: 'max' });
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(requests('turn/start')[0]?.params).not.toHaveProperty('effort');
    expect(readFileSync(workerLogFile(context, TASK), 'utf8')).toContain(
      'effort max is not offered by gpt-x; its default applies',
    );
  });

  it('[cli-181] a user task runs without a sandbox, with the hooks feature on at the start and at the resume', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: handshake,
      then: { 'turn/start': finishes },
    });
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(requests('thread/start')[0]?.params).toMatchObject({
      sandbox: 'danger-full-access',
      config: { 'features.hooks': true },
    });
    createSessionStore(context.dirs.state).record(TASK, SESSION);
    stub.patch(TASK, {
      status: 'running',
      run: 'runBBBBBBBBBBBBBB',
      sessionId: SESSION,
      next: 'resume',
    });
    await stub.addNote(TASK, { author: 'user', kind: 'comment', text: 'again' });
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(requests('thread/resume')[0]?.params).toMatchObject({
      config: { 'features.hooks': true },
    });
    expect(requests('turn/start')[0]?.params).toMatchObject({
      sandboxPolicy: { type: 'dangerFullAccess' },
    });
  });

  it('[cli-181] a failed turn fails the task with the neutral note and posts no reply', async () => {
    const { stub, context, deps } = await onCodex({
      answers: handshake,
      then: {
        'turn/start': [
          turnStarted(),
          turnCompleted('failed', { message: 'sandbox broke', codexErrorInfo: 'sandboxError' }),
        ],
      },
    });
    expect(await runWorker(context, TASK, deps)).toBe(1);
    expect(await agentReplies(stub)).toEqual([]);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain(
      'The agent stopped with an error on test-machine: sandbox broke.',
    );
  });

  it('[cli-181] an app-server that refuses the thread ends the run as a failure naming the error', async () => {
    const { stub, context, deps } = await onCodex({
      answers: {
        ...handshake,
        'thread/start': { error: { code: -32000, message: 'no such model' } },
      },
    });
    expect(await runWorker(context, TASK, deps)).toBe(1);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain('no such model');
  });

  it('[cli-181] an app-server that exits before it answers fails the task with the exit note', async () => {
    const { stub, context, deps } = await onCodex({
      answers: { ...handshake, 'thread/start': { exit: 3 } },
    });
    expect(await runWorker(context, TASK, deps)).toBe(1);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toContain(
      '`codex` exited on test-machine before it finished (exit 3).',
    );
  });

  it('[cli-182] a message sent while a turn runs goes in as turn/steer and is acknowledged from its answer', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: handshake,
      then: {
        'turn/start': [turnStarted(), itemStarted(commandStarted('call/1', 'sleep 5'))],
        'turn/steer': [itemCompleted(agentMessage('msg-1', 'steered')), turnCompleted('completed')],
      },
    });
    stub.patch(TASK, { autoDone: false });
    const done = runWorker(context, TASK, deps);
    await until(() => requests('turn/start').length === 1, 'the turn');
    await stub.sendToRun(TASK, 'also check the docs');
    await until(() => stub.bodies('ack-messages').length > 0, 'the acknowledgement');
    expect(await done).toBe(0);
    const [steer] = requests('turn/steer');
    expect(steer?.params).toMatchObject({
      threadId: CODEX_THREAD,
      expectedTurnId: 'turn-1',
      input: [{ type: 'text', text: expect.stringContaining('also check the docs') }],
    });
    expect(stub.bodies('ack-messages')[0]).toMatchObject({ ids: ['n1'] });
    expect(requests('turn/start')).toHaveLength(1);
    expect(await agentReplies(stub)).toEqual(['steered']);
  });

  it('[cli-182] a steer the app-server refuses because the turn ended goes in again as a new turn', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: {
        ...handshake,
        'turn/steer': { error: { code: -32000, message: 'no active turn to steer' } },
      },
      then: { 'turn/start': [turnStarted(), itemCompleted(agentMessage('msg-1', 'working'))] },
    });
    const done = runWorker(context, TASK, deps);
    await until(() => requests('turn/start').length === 1, 'the turn');
    await stub.sendToRun(TASK, 'one more thing');
    await until(() => requests('turn/start').length === 2, 'the second turn');
    expect(requests('turn/steer')).toHaveLength(1);
    expect(requests('turn/start')[1]?.params).toMatchObject({
      input: [{ type: 'text', text: expect.stringContaining('one more thing') }],
    });
    stub.requestStop(TASK);
    await done;
  });

  it('[cli-182] a message that arrives once the turn is over starts the next turn on the same thread', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: handshake,
      then: { 'turn/start': finishes },
    });
    const release = stub.holdCommand('add-note');
    const done = runWorker(context, TASK, { ...deps, tickMs: 60_000 });
    await until(() => stub.commands().includes('add-note'), 'the reply');
    await stub.sendToRun(TASK, 'Pause now');
    release();
    expect(await done).toBe(0);
    expect(requests('turn/start')).toHaveLength(2);
    expect(requests('turn/start')[1]?.params).toMatchObject({
      threadId: CODEX_THREAD,
      input: [{ type: 'text', text: expect.stringContaining('Pause now') }],
    });
    expect(requests('turn/steer')).toHaveLength(0);
    expect(requests('thread/start')).toHaveLength(1);
  });

  it('[cli-183] a stop interrupts the turn, the thread ends, and the card says stopped', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: handshake,
      then: {
        'turn/start': [turnStarted(), itemStarted(commandStarted('call/1', 'sleep 60'))],
        'turn/interrupt': [turnCompleted('interrupted')],
      },
    });
    const done = runWorker(context, TASK, { ...deps, stopKillMs: 5_000 });
    await until(() => requests('turn/start').length === 1, 'the turn');
    stub.requestStop(TASK);
    expect(await done).toBe(0);
    expect(requests('turn/interrupt')[0]?.params).toEqual({
      threadId: CODEX_THREAD,
      turnId: 'turn-1',
    });
    expect(stub.bodies('ack-messages').some((body) => body.stop === true)).toBe(true);
    expect(await plain(stub, String(stub.bodies('stopped')[0]?.body))).toBe('Stopped by you.');
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
  });

  it('[cli-183] a Codex run idle past the inactivity limit is interrupted and gets the same note as a Claude run', async () => {
    const { stub, context, deps, requests } = await onCodex(
      {
        answers: handshake,
        then: {
          'turn/start': [turnStarted()],
          'turn/interrupt': [turnCompleted('interrupted')],
        },
      },
      { config: 'inactivityMinutes: 0.03\n' },
    );
    expect(await runWorker(context, TASK, deps)).toBe(1);
    expect(requests('turn/interrupt')).toHaveLength(1);
    expect(stub.tasks.get(TASK)?.status).toBe('needs-me');
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toMatch(
      /no tool call for 0.03 minutes/,
    );
  });

  it('[cli-183] an app-server that does not answer the interrupt is signalled after the grace, before the kill', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: { ...handshake, 'turn/interrupt': { silent: true } },
      then: { 'turn/start': [turnStarted(), itemStarted(commandStarted('call/1', 'sleep 60'))] },
    });
    const done = runWorker(context, TASK, { ...deps, stopKillMs: 10_000 });
    await until(() => requests('turn/start').length === 1, 'the turn');
    stub.requestStop(TASK);
    const stoppedAt = Date.now();
    expect(await done).toBe(0);
    expect(Date.now() - stoppedAt).toBeGreaterThanOrEqual(SHORT.interruptGraceMs - 10);
    expect(Date.now() - stoppedAt).toBeLessThan(5_000);
    expect(requests('turn/interrupt')).toHaveLength(1);
    expect(stub.commands()).toContain('stopped');
  });

  it('[cli-184] a resume sends thread/resume with the stored thread id and starts no new thread', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: handshake,
      then: { 'turn/start': finishes },
    });
    createSessionStore(context.dirs.state).record(TASK, SESSION);
    stub.patch(TASK, { sessionId: SESSION, next: 'resume' });
    await stub.addNote(TASK, { author: 'user', kind: 'comment', text: 'use the second option' });
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(requests('thread/resume')[0]?.params).toMatchObject({
      threadId: SESSION,
      approvalPolicy: 'never',
    });
    expect(requests('thread/start')).toHaveLength(0);
    expect(requests('turn/start')[0]?.params).toMatchObject({
      input: [{ type: 'text', text: expect.stringContaining('use the second option') }],
    });
  });

  it('[cli-219] a fork sends thread/fork with the id of the parent thread, records the new thread and sends the fork prompt as the first turn', async () => {
    const { stub, context, deps, requests } = await onCodex(
      {
        answers: {
          ...handshake,
          'thread/fork': { result: { thread: { id: CODEX_THREAD }, model: 'gpt-fake' } },
        },
        then: { 'turn/start': finishes },
      },
      { forkOf: 'parentAA' },
    );
    await stub.addTask({
      id: 'parentAA',
      status: 'needs-me',
      machine: 'test-machine',
      sessionId: SESSION,
      engine: 'codex',
    });
    createSessionStore(context.dirs.state).record('parentAA', SESSION);
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(requests().map((entry) => entry.method)).toEqual([
      'initialize',
      'initialized',
      'thread/fork',
      'turn/start',
    ]);
    expect(requests('thread/fork')[0]?.params).toMatchObject({
      threadId: SESSION,
      approvalPolicy: 'never',
    });
    expect(requests('turn/start')[0]?.params).toMatchObject({
      threadId: CODEX_THREAD,
      input: [{ type: 'text', text: expect.stringContaining('hello') }],
    });
    expect(stub.bodies('update-task').some((body) => body.sessionId === CODEX_THREAD)).toBe(true);
    expect(createSessionStore(context.dirs.state).has(TASK, CODEX_THREAD)).toBe(true);
  });

  it('[cli-224] the token and rate limit notifications of a run store the model window and the usage windows and put the context on the card', async () => {
    const { stub, context, deps } = await onCodex(
      {
        answers: handshake,
        then: {
          'turn/start': [
            turnStarted(),
            codexMessage('thread/tokenUsage/updated', {
              threadId: CODEX_THREAD,
              turnId: CODEX_TURN,
              tokenUsage: {
                total: {},
                last: { inputTokens: 900, outputTokens: 100 },
                modelContextWindow: 400_000,
              },
            }),
            codexMessage('account/rateLimits/updated', {
              rateLimits: {
                primary: { usedPercent: 91, windowDurationMins: 300, resetsAt: 1_800_000_000 },
                secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: 1_800_600_000 },
              },
            }),
            itemCompleted(agentMessage('msg-1', 'all done')),
            turnCompleted('completed'),
          ],
        },
      },
      { config: CODER, agent: 'coder' },
    );
    stub.patch(TASK, { autoDone: false });
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(
      JSON.parse(readFileSync(path.join(context.dirs.state, 'usage.codex.json'), 'utf8')),
    ).toMatchObject({
      fiveHour: { utilization: 0.91, resetsAt: new Date(1_800_000_000_000).toISOString() },
      sevenDay: { utilization: 0.12, resetsAt: new Date(1_800_600_000_000).toISOString() },
    });
    expect(JSON.parse(readFileSync(contextWindowsFile(context.dirs.state), 'utf8'))).toMatchObject({
      'gpt-fake': { window: 400_000 },
    });
    expect((await contexts(stub, 0)).at(-1)).toMatchObject({
      used: 1000,
      window: 400_000,
      model: 'gpt-fake',
    });
    expect(existsSync(path.join(context.dirs.state, 'usage.json'))).toBe(false);
  });

  it('[cli-185] a machine whose PATH has no codex fails the task with the install note and starts nothing', async () => {
    const { stub, context, entries } = await setup('hello', { env: { PATH: tmpDir() } });
    stub.patch(TASK, { engine: 'codex' });
    expect(await runWorker(context, TASK, { tickMs: 20, uploadMs: 30, stopKillMs: 150 })).toBe(1);
    expect(entries()).toEqual([]);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toBe(
      'The worker could not start: Codex is not installed on test-machine. Install it and sign in with `codex login`, then Retry.',
    );
  });

  it('[cli-185] a Codex the worker probed as older than the supported range fails the task with its version and the update, and starts nothing', async () => {
    const { stub, context, deps, requests } = await onCodex({
      answers: handshake,
      then: { 'turn/start': finishes },
    });
    mkdirSync(context.dirs.state, { recursive: true });
    writeFileSync(
      probesFile(context.dirs.state),
      JSON.stringify([
        {
          id: 'codex',
          version: '0.170.0',
          supported: false,
          problem: '0.170.0 is older than 0.180.0, the oldest this CLI supports',
        },
      ]),
    );
    expect(await runWorker(context, TASK, deps)).toBe(1);
    expect(requests()).toEqual([]);
    expect(await plain(stub, String(stub.bodies('fail')[0]?.body))).toBe(
      'The worker could not start: Codex on test-machine: 0.170.0 is older than 0.180.0, the oldest this CLI supports. Run `codex update` and restart the worker, then Retry.',
    );
  });

  it.each([
    ['no probe recorded yet', null],
    [
      'a probe that could not read the version',
      { id: 'codex', version: null, supported: false, problem: 'its version could not be read' },
    ],
  ])('[cli-185] a Codex task starts on Codex with %s', async (_, entry) => {
    const { context, deps, requests } = await onCodex({
      answers: handshake,
      then: { 'turn/start': finishes },
    });
    if (entry !== null) {
      mkdirSync(context.dirs.state, { recursive: true });
      writeFileSync(probesFile(context.dirs.state), JSON.stringify([entry]));
    }
    expect(await runWorker(context, TASK, deps)).toBe(0);
    expect(requests('turn/start')).toHaveLength(1);
  });

  it('[cli-185] an engine on the task itself beats the engine of its agent', async () => {
    const { stub, context, fast, args } = await setup('hello', { agent: 'coder', config: CODER });
    stub.patch(TASK, { engine: 'claude' });
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(args()).toEqual(expect.arrayContaining(['--agent', 'coder', '--permission-mode']));
  });
});

const KEY = 'sk-made-up-key-0123456789';
const KIMI_URL = 'https://api.moonshot.ai/anthropic';
const KIMI: EndpointProfile = {
  name: 'kimi',
  baseUrl: KIMI_URL,
  key: KEY,
  models: {
    fable: 'kimi-k3[1m]',
    opus: 'kimi-k3[1m]',
    sonnet: 'kimi-k3',
    haiku: 'kimi-k3-mini',
    subagent: 'kimi-k3',
  },
  structuredOutputs: false,
};

function argvShape(args: readonly string[] | undefined, runDir: string): string[] {
  return (args ?? []).map((arg) =>
    arg
      .replaceAll(runDir, '<run>')
      .replace(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, '<session>'),
  );
}

async function onKimi(prompt: string, options: Parameters<typeof setup>[1] = {}) {
  const set = await setup(prompt, {
    ...options,
    env: {
      FAKE_MODEL: 'kimi-k3[1m]',
      ANTHROPIC_API_KEY: 'made-up-anthropic-key',
      ANTHROPIC_MODEL: 'made-up-model',
      CLAUDE_CODE_OAUTH_TOKEN: 'made-up-oauth-token',
      ...options.env,
    },
  });
  saveEndpointProfile(set.context.dirs.config, KIMI, false);
  set.stub.patch(TASK, { engine: 'claude:kimi' });
  const started: { args: readonly string[]; env: Record<string, string | undefined> }[] = [];
  const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, startOptions) => {
    started.push({ args, env: startOptions.env });
    return set.startClaude(args, startOptions);
  };
  return { ...set, started, fast: { ...set.fast, startClaude } };
}

describe('a task on an endpoint profile', () => {
  it('[cli-205] starts claude with the environment of the profile, the arguments of a plain run and the key in no argument', async () => {
    const plain = await setup('go');
    const plainArgs: (readonly string[])[] = [];
    const startPlain: NonNullable<WorkerDeps['startClaude']> = (args, startOptions) => {
      plainArgs.push(args);
      return plain.startClaude(args, startOptions);
    };
    expect(await runWorker(plain.context, TASK, { ...plain.fast, startClaude: startPlain })).toBe(
      0,
    );
    const { context, fast, started } = await onKimi('go');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    const [run] = started;
    expect(argvShape(run?.args, context.dirs.run)).toEqual(
      argvShape(plainArgs[0], plain.context.dirs.run),
    );
    expect(run?.env).toMatchObject({
      ANTHROPIC_BASE_URL: KIMI_URL,
      ANTHROPIC_AUTH_TOKEN: KEY,
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'kimi-k3[1m]',
      CLAUDE_CODE_DISABLE_STRUCTURED_OUTPUTS: '1',
      CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0',
    });
    expect(run?.env).not.toHaveProperty('ANTHROPIC_MODEL');
    expect(run?.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
    const argv = JSON.stringify(run?.args);
    expect(argv).not.toContain(KEY);
    expect(argv).not.toContain('moonshot');
  });

  it('[cli-206] puts the model the stream reports in the context reading of the card', async () => {
    const { stub, context, fast } = await onKimi('#usage go');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect((await contexts(stub, 0)).at(-1)).toMatchObject({ used: 50_000, model: 'kimi-k3[1m]' });
  });

  it('[cli-207] records no usage window from a rate limit event of the run', async () => {
    const { context, fast } = await onKimi('#usage go');
    expect(await runWorker(context, TASK, fast)).toBe(0);
    expect(existsSync(path.join(context.dirs.state, 'usage.json'))).toBe(false);
  });

  it('[cli-208] a refused key fails the task naming the profile and its endpoint, never the Claude login', async () => {
    const { stub, context, fast } = await onKimi('#unauthorized');
    expect(await runWorker(context, TASK, fast)).toBe(1);
    const note = await plain(stub, String(stub.bodies('fail')[0]?.body));
    expect(note).toContain(
      `The key of endpoint profile kimi (${KIMI_URL}) was refused on test-machine. Run \`rumo engines profile add kimi --replace\` on test-machine with a valid key, then Retry.`,
    );
    expect(note).not.toContain('claude auth login');
    expect(note).not.toContain(KEY);
  });

  it('[cli-209] refuses to start a profile with an empty key before anything is spawned or written', async () => {
    const { stub, context, fast, started, entries } = await onKimi('go');
    const engine = createClaudeEngine(engineHost(context, fast.startClaude), { ...KIMI, key: '' });
    expect(await runWorker(context, TASK, { ...fast, engine })).toBe(1);
    expect(started).toEqual([]);
    expect(entries()).toEqual([]);
    expect(existsSync(path.join(context.dirs.run, `${TASK}.agents`))).toBe(false);
    const note = await plain(stub, String(stub.bodies('fail')[0]?.body));
    expect(note).toContain(
      `refusing to start: ANTHROPIC_BASE_URL without ANTHROPIC_AUTH_TOKEN would send the Claude login to ${KIMI_URL}`,
    );
  });

  it('[cli-210] writes the automatic title through the worker environment, never the profile endpoint', async () => {
    const set = await onKimi('hello', { title: defaultTitle('hello') });
    await set.stub.setTitleRules(
      1,
      JSON.stringify({ version: 1, rules: [{ pattern: '.', title: 'name it' }] }),
    );
    const asked: { file: string; options: object }[] = [];
    const rt = {
      ...set.context.rt,
      exec: (
        file: string,
        args: readonly string[],
        options: Parameters<typeof execFileText>[2],
      ) => {
        if (file !== 'claude') return execFileText(file, args, options);
        asked.push({ file, options });
        return Promise.resolve({ code: 1, stdout: '' });
      },
    };
    expect(await runWorker({ ...set.context, rt }, TASK, set.fast)).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.options).not.toHaveProperty('env');
    expect(JSON.stringify(asked)).not.toContain('ANTHROPIC');
    expect(set.started[0]?.env.ANTHROPIC_BASE_URL).toBe(KIMI_URL);
  });

  it('[cli-211] a run on Claude with no profile gets its input environment plus the wait ceiling and nothing else', async () => {
    const set = await setup('go', {
      env: { ANTHROPIC_BASE_URL: 'https://gateway.invalid', ANTHROPIC_AUTH_TOKEN: 'made-up-token' },
    });
    const started: Record<string, string | undefined>[] = [];
    let input: EngineRunInput['env'] = {};
    const startClaude: NonNullable<WorkerDeps['startClaude']> = (args, startOptions) => {
      started.push(startOptions.env);
      return set.startClaude(args, startOptions);
    };
    const real = createClaudeEngine(engineHost(set.context, startClaude));
    const engine: Engine = {
      ...real,
      prepare: (run) => {
        input = run.env;
        return real.prepare(run);
      },
    };
    expect(await runWorker(set.context, TASK, { ...set.fast, startClaude, engine })).toBe(0);
    expect(started[0]).toEqual({ ...input, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0' });
    expect(input.ANTHROPIC_BASE_URL).toBe('https://gateway.invalid');
  });
});
