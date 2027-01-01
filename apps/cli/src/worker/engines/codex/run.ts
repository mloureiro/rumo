import { spawn, type ChildProcess } from 'node:child_process';

import { isRecord } from '../../../domain/values.js';
import { PART_VERSION } from '../../../version.js';
import type {
  AgentChannel,
  EngineEvent,
  EngineHost,
  EngineRun,
  EngineRunInput,
  ProcessStarter,
} from '../engine.js';
import { answerServerRequest } from './approvals.js';
import { CODEX_PROGRAM } from './program.js';
import type { ServerNotification } from './protocol/ServerNotification.ts';
import { openRpcPeer } from './rpc.js';
import {
  threadParameters,
  turnParameters,
  unlistedEffort,
  type ThreadSettings,
} from './thread-config.js';
import { createCodexTranslator } from './translate.js';

export const STOP_KILL_MS = 30_000;
export const CLOSE_GRACE_MS = 5_000;
export const INTERRUPT_GRACE_MS = 5_000;

export interface RunTiming {
  readonly closeGraceMs: number;
  readonly interruptGraceMs: number;
}

export interface CodexRunOptions {
  readonly input: EngineRunInput;
  readonly host: EngineHost;
  readonly settings: ThreadSettings;
  readonly timing: RunTiming;
  readonly onEvent: (event: EngineEvent) => void;
}

interface Queued {
  readonly text: string;
  readonly id: string | undefined;
}

export const defaultStarter: ProcessStarter = (args, options) =>
  spawn(CODEX_PROGRAM, [...args], {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

export function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      return;
    }
  }
}

function idIn(answer: unknown, key: 'thread' | 'turn'): string | null {
  if (!isRecord(answer)) return null;
  const found = answer[key];
  return isRecord(found) && typeof found.id === 'string' ? found.id : null;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function startCodexRun(options: CodexRunOptions): EngineRun {
  const { input, host, settings, timing, onEvent } = options;
  const child = (host.start ?? defaultStarter)(['app-server'], {
    cwd: input.cwd,
    env: input.env,
  });
  const rpc = openRpcPeer(child, {
    onLine: (line) => {
      onEvent({ kind: 'output', line });
    },
  });
  const translate = createCodexTranslator(() => threadModel);
  const restricted = input.agent !== undefined;

  const queue: Queued[] = [];
  const finishedTurns = new Set<string>();
  let threadId: string | null = null;
  let threadModel: string | null = null;
  let activeTurn: string | null = null;
  let starting = true;
  let busy = false;
  let inputOpen = true;
  let stopping = false;
  let stdinEnded = false;
  let processEnded = false;

  const exited = new Promise<{ code: number | null; spawnError: Error | null }>((resolve) => {
    child.once('error', (error) => {
      processEnded = true;
      resolve({ code: null, spawnError: error });
    });
    child.once('close', (code) => {
      processEnded = true;
      resolve({ code, spawnError: null });
    });
  });
  const drained = new Promise<void>((resolve) => {
    if (child.stdout === null) resolve();
    else child.stdout.once('close', resolve);
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    onEvent({ kind: 'diagnostic', line: chunk.toString('utf8') });
  });

  const signalIfRunning = (signal: NodeJS.Signals): void => {
    if (child.exitCode === null && child.signalCode === null) signalGroup(child, signal);
  };

  const endStdin = (): void => {
    if (stdinEnded) return;
    stdinEnded = true;
    child.stdin?.end();
    setTimeout(() => {
      signalIfRunning('SIGTERM');
    }, timing.closeGraceMs).unref();
  };

  const maybeFinish = (): void => {
    if (inputOpen || starting || busy || activeTurn !== null || queue.length > 0) return;
    endStdin();
  };

  const interrupt = (): void => {
    if (threadId === null || activeTurn === null) return;
    rpc.request('turn/interrupt', { threadId, turnId: activeTurn }).catch(() => undefined);
  };

  const fail = (error: unknown): void => {
    onEvent({ kind: 'diagnostic', line: describe(error) });
    if (!processEnded) onEvent({ kind: 'turn-ended', text: describe(error), isError: true });
    starting = false;
    busy = false;
    inputOpen = false;
    queue.length = 0;
    endStdin();
  };

  const settle = (): void => {
    pump();
    maybeFinish();
  };

  const deliver = async (next: Queued, thread: string): Promise<void> => {
    const content = [{ type: 'text' as const, text: next.text, text_elements: [] }];
    const messageId = next.id === undefined ? {} : { clientUserMessageId: next.id };
    if (activeTurn === null) {
      try {
        const answer = await rpc.request('turn/start', {
          ...turnParameters(input, settings),
          ...messageId,
          threadId: thread,
          input: content,
        });
        queue.shift();
        const turn = idIn(answer, 'turn');
        if (turn !== null && !finishedTurns.has(turn)) activeTurn = turn;
        if (next.id !== undefined) onEvent({ kind: 'taken', id: next.id });
        if (stopping) interrupt();
      } catch (error) {
        queue.shift();
        fail(error);
        return;
      }
    } else {
      try {
        await rpc.request('turn/steer', {
          ...messageId,
          threadId: thread,
          input: content,
          expectedTurnId: activeTurn,
        });
        queue.shift();
        if (next.id !== undefined) onEvent({ kind: 'taken', id: next.id });
      } catch {
        activeTurn = null;
      }
    }
    busy = false;
    settle();
  };

  function pump(): void {
    const next = queue[0];
    if (threadId === null || busy || next === undefined) return;
    busy = true;
    void deliver(next, threadId);
  }

  const unreadable = (notification: ServerNotification, error: unknown): string =>
    `the app-server sent ${notification.method} in a shape this CLI cannot read: ${describe(error)}`;

  const endTurn = (notification: ServerNotification): void => {
    try {
      for (const event of translate(notification)) onEvent(event);
    } catch (error) {
      const line = unreadable(notification, error);
      onEvent({ kind: 'diagnostic', line });
      onEvent({ kind: 'turn-ended', text: line, isError: true });
    }
    const turn = idIn(notification.params, 'turn') ?? activeTurn;
    if (turn !== null) finishedTurns.add(turn);
    activeTurn = null;
    settle();
  };

  const handleNotification = (notification: ServerNotification): void => {
    if (notification.method === 'turn/started') {
      const { id } = notification.params.turn;
      if (!finishedTurns.has(id)) activeTurn = id;
      return;
    }
    for (const event of translate(notification)) onEvent(event);
  };
  rpc.onNotification((notification) => {
    if (notification.method === 'turn/completed') {
      endTurn(notification);
      return;
    }
    try {
      handleNotification(notification);
    } catch (error) {
      onEvent({ kind: 'diagnostic', line: unreadable(notification, error) });
    }
  });
  rpc.onRequest((request) => answerServerRequest(request, restricted));

  const begin = async (): Promise<void> => {
    try {
      await rpc.request('initialize', {
        clientInfo: { name: 'rumo', title: null, version: PART_VERSION },
        capabilities: null,
      });
      rpc.notify('initialized');
      const dropped = unlistedEffort(input, settings.models);
      if (dropped !== null) {
        onEvent({
          kind: 'diagnostic',
          line: `effort ${dropped.effort} is not offered by ${dropped.model}; its default applies`,
        });
      }
      const { plan } = input;
      const answer =
        plan.kind === 'resume'
          ? await rpc.request('thread/resume', {
              ...threadParameters(input, settings),
              threadId: plan.sessionId,
            })
          : plan.kind === 'fork'
            ? await rpc.request('thread/fork', {
                ...threadParameters(input, settings),
                threadId: plan.fromSessionId,
              })
            : await rpc.request('thread/start', threadParameters(input, settings));
      const id = idIn(answer, 'thread');
      if (id === null) throw new Error('the app-server answered without a thread');
      threadModel = isRecord(answer) && typeof answer.model === 'string' ? answer.model : null;
      onEvent({ kind: 'session', id });
      threadId = id;
      starting = false;
      settle();
    } catch (error) {
      fail(error);
    }
  };
  void begin();

  const channel: AgentChannel = {
    get open() {
      return inputOpen;
    },
    send(text, id) {
      if (!inputOpen) return false;
      queue.push({ text, id });
      pump();
      return true;
    },
    closeInput() {
      inputOpen = false;
      maybeFinish();
    },
    stop(killAfterMs = STOP_KILL_MS) {
      if (stopping) return;
      stopping = true;
      inputOpen = false;
      queue.length = 0;
      interrupt();
      setTimeout(() => {
        signalIfRunning('SIGINT');
      }, timing.interruptGraceMs).unref();
      setTimeout(() => {
        signalIfRunning('SIGKILL');
      }, killAfterMs).unref();
      maybeFinish();
    },
    killGroup() {
      signalGroup(child, 'SIGKILL');
    },
  };
  return { channel, processGroup: child.pid, exited, drained };
}
