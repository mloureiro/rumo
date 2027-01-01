import type { ChildProcess } from 'node:child_process';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { InitializeParams } from '../src/worker/engines/codex/protocol/InitializeParams.ts';
import type { ServerNotification } from '../src/worker/engines/codex/protocol/ServerNotification.ts';
import type { ServerRequest } from '../src/worker/engines/codex/protocol/ServerRequest.ts';
import {
  METHOD_NOT_FOUND,
  RpcError,
  openRpcPeer,
  type RpcPeer,
} from '../src/worker/engines/codex/rpc.ts';
import { rewriteSpecifiers } from '../scripts/codex-protocol.ts';
import {
  fakeCodexStarter,
  readFakeLog,
  writeScenario,
  type FakeScenario,
} from './support/fake-codex.ts';
import { tmpDir } from './support/files.ts';

const INITIALIZE: InitializeParams = {
  clientInfo: { name: 'rumo', title: null, version: '0.0.0' },
  capabilities: null,
};

const ASK: ServerRequest = {
  method: 'item/tool/requestUserInput',
  id: 'server-1',
  params: {
    threadId: 't',
    turnId: 'u',
    itemId: 'i',
    questions: [],
    isBlocking: false,
    autoResolutionMs: null,
  },
};

const WARNING: ServerNotification = {
  method: 'configWarning',
  params: { summary: 'careful', details: null },
};

const children: ChildProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
});

function start(scenario: FakeScenario, lines: string[] = []) {
  const directory = tmpDir();
  const scenarioFile = path.join(directory, 'scenario.json');
  const logFile = path.join(directory, 'log.jsonl');
  writeScenario(scenarioFile, scenario);
  const child = fakeCodexStarter(scenarioFile, logFile)([], { cwd: directory, env: {} });
  children.push(child);
  const peer: RpcPeer = openRpcPeer(child, { onLine: (line) => lines.push(line) });
  return { peer, child, log: () => readFakeLog(logFile) };
}

describe('the Codex app-server peer', () => {
  it('[cli-170] a request goes out as a numbered line with no jsonrpc field and resolves with its answer', async () => {
    const { peer, log } = start({ answers: { initialize: { result: { userAgent: 'fake' } } } });
    await expect(peer.request('initialize', INITIALIZE)).resolves.toEqual({ userAgent: 'fake' });
    await peer.request('thread/list', {});
    expect(log()).toEqual([
      { id: 1, method: 'initialize', params: INITIALIZE },
      { id: 2, method: 'thread/list', params: {} },
    ]);
  });

  it('[cli-170] an error answer rejects with its code and message', async () => {
    const { peer } = start({
      answers: { 'thread/resume': { error: { code: -32600, message: 'no such thread' } } },
    });
    const failure = await peer.request('thread/resume', { threadId: 'gone' }).catch((e) => e);
    expect(failure).toBeInstanceOf(RpcError);
    expect(failure).toMatchObject({ code: -32600, message: 'no such thread' });
  });

  it('[cli-170] a notification is sent without an id and one from the server reaches its handler', async () => {
    const { peer, log } = start({ then: { initialize: [{ notification: WARNING }] } });
    const seen: ServerNotification[] = [];
    peer.onNotification((notification) => seen.push(notification));
    await peer.request('initialize', INITIALIZE);
    peer.notify('initialized');
    await vi.waitFor(() => {
      expect(seen).toEqual([WARNING]);
      expect(log()).toContainEqual({ method: 'initialized' });
    });
  });

  it('[cli-170] a server request is answered with its handler value or error, and with method-not-found without one', async () => {
    const { peer, log } = start({
      then: { initialize: [{ request: ASK }, { request: { ...ASK, id: 'server-2' } }] },
    });
    peer.onRequest((request) => {
      if (request.id === 'server-1') return { answers: {} };
      throw new RpcError(-32000, 'refused', { why: 'test' });
    });
    await peer.request('initialize', INITIALIZE);
    await vi.waitFor(() => {
      expect(log()).toContainEqual({ id: 'server-1', result: { answers: {} } });
      expect(log()).toContainEqual({
        id: 'server-2',
        error: { code: -32000, message: 'refused', data: { why: 'test' } },
      });
    });
  });

  it('[cli-170] a server request with no handler is answered method-not-found', async () => {
    const { peer, log } = start({ then: { initialize: [{ request: ASK }] } });
    await peer.request('initialize', INITIALIZE);
    await vi.waitFor(() => {
      expect(log()).toContainEqual({
        id: 'server-1',
        error: { code: METHOD_NOT_FOUND, message: 'no handler for item/tool/requestUserInput' },
      });
    });
  });

  it('[cli-170] every line the server writes reaches the line callback', async () => {
    const lines: string[] = [];
    const { peer } = start({ then: { initialize: [{ notification: WARNING }] } }, lines);
    await peer.request('initialize', INITIALIZE);
    await vi.waitFor(() => {
      expect(lines.map((line) => JSON.parse(line).method ?? 'answer')).toEqual([
        'answer',
        'configWarning',
      ]);
    });
  });

  it('[cli-170] every pending request is rejected when the process exits, and later ones fail at once', async () => {
    const { peer } = start({
      answers: { 'thread/list': { silent: true }, 'thread/start': { exit: 3 } },
    });
    const waiting = peer.request('thread/list', {}).catch((e: Error) => e);
    const crashing = peer.request('thread/start', {}).catch((e: Error) => e);
    expect(await waiting).toMatchObject({ message: 'the app-server closed (exit 3)' });
    expect(await crashing).toMatchObject({ message: 'the app-server closed (exit 3)' });
    await expect(peer.request('thread/list', {})).rejects.toThrow('the app-server closed');
  });
});

describe('the Codex protocol pin', () => {
  const files = new Set([
    'index.ts',
    'v2/Thread.ts',
    'v2/Other.ts',
    'v2/index.ts',
    'serde_json/JsonValue.ts',
  ]);

  it('[cli-171] a relative specifier gets .ts, a folder gets /index.ts, and a package specifier is left alone', () => {
    const thread = [
      'import type { Other } from "./Other";',
      'import type { JsonValue } from "../serde_json/JsonValue";',
      'import type { Fs } from "node:fs";',
    ].join('\n');
    expect(rewriteSpecifiers(thread, 'v2/Thread.ts', files)).toBe(
      [
        'import type { Other } from "./Other.ts";',
        'import type { JsonValue } from "../serde_json/JsonValue.ts";',
        'import type { Fs } from "node:fs";',
      ].join('\n'),
    );
    expect(rewriteSpecifiers('export * from "./v2";', 'index.ts', files)).toBe(
      'export * from "./v2/index.ts";',
    );
  });

  it('[cli-171] a specifier that matches no file in the tree is an error', () => {
    expect(() => rewriteSpecifiers('import type { X } from "./Gone";', 'index.ts', files)).toThrow(
      'matches no file',
    );
  });
});
