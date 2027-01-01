import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import type { ProcessStarter } from '../../src/worker/engines/engine.ts';
import type { RequestId } from '../../src/worker/engines/codex/protocol/RequestId.ts';
import type { ServerNotification } from '../../src/worker/engines/codex/protocol/ServerNotification.ts';
import type { ServerRequest } from '../../src/worker/engines/codex/protocol/ServerRequest.ts';

export type FakeOutcome =
  | { readonly result: unknown }
  | { readonly error: { readonly code: number; readonly message: string } }
  | { readonly silent: true }
  | { readonly exit: number };

export interface FakeHook {
  readonly payload: Record<string, unknown>;
  readonly denied: readonly FakeMessage[];
  readonly allowed: readonly FakeMessage[];
}

export type FakeMessage =
  | { readonly notification: ServerNotification }
  | { readonly request: ServerRequest }
  | { readonly hook: FakeHook };

export interface FakeScenario {
  readonly answers?: Readonly<Record<string, FakeOutcome | readonly FakeOutcome[]>>;
  readonly then?: Readonly<Record<string, readonly FakeMessage[]>>;
}

export type FakeLogEntry = Record<string, unknown>;

const FAKE_PATH = fileURLToPath(import.meta.url);

export const ORDINAL = '$call';

export function fakeCodexStarter(scenarioFile: string, logFile: string): ProcessStarter {
  return (_args, { cwd, env }) =>
    spawn(process.execPath, [FAKE_PATH, scenarioFile, logFile], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
}

export function writeScenario(file: string, scenario: FakeScenario): void {
  writeFileSync(file, JSON.stringify(scenario));
}

export function readFakeLog(file: string): FakeLogEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as FakeLogEntry);
}

function runFake(scenarioFile: string, logFile: string): void {
  const scenario = JSON.parse(readFileSync(scenarioFile, 'utf8')) as FakeScenario;
  const emit = (message: Record<string, unknown>) => {
    process.stdout.write(`${JSON.stringify(message)}\n`);
  };
  const reply = (id: RequestId, outcome: FakeOutcome | undefined) => {
    if (outcome === undefined) emit({ id, result: {} });
    else if ('result' in outcome) emit({ id, result: outcome.result });
    else if ('error' in outcome) emit({ id, error: outcome.error });
  };

  const calls = new Map<string, number>();
  const numbered = <T>(value: T, ordinal: number): T =>
    JSON.parse(JSON.stringify(value).replaceAll(ORDINAL, String(ordinal))) as T;

  let hookCommand: string | null = null;
  const play = (next: FakeMessage): void => {
    if ('hook' in next) {
      const ran = spawnSync('/bin/sh', ['-c', hookCommand ?? 'exit 99'], {
        input: JSON.stringify(next.hook.payload),
        encoding: 'utf8',
      });
      appendFileSync(
        logFile,
        `${JSON.stringify({ hook: { status: ran.status, stdout: ran.stdout, stderr: ran.stderr } })}\n`,
      );
      const refused = ran.status === 2 || ran.stdout.includes('"permissionDecision":"deny"');
      for (const reply of refused ? next.hook.denied : next.hook.allowed) play(reply);
      return;
    }
    emit('notification' in next ? next.notification : next.request);
  };

  const lines = readline.createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    appendFileSync(logFile, `${line}\n`);
    const message = JSON.parse(line) as {
      id?: RequestId;
      method?: string;
      params?: { config?: { hooks?: { PreToolUse?: { hooks?: { command?: string }[] }[] } } };
    };
    hookCommand =
      message.params?.config?.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command ?? hookCommand;
    if (message.method === undefined) return;
    const ordinal = (calls.get(message.method) ?? 0) + 1;
    calls.set(message.method, ordinal);
    const configured = scenario.answers?.[message.method];
    const outcome = Array.isArray(configured)
      ? (configured as readonly FakeOutcome[])[Math.min(ordinal, configured.length) - 1]
      : (configured as FakeOutcome | undefined);
    if (outcome !== undefined && 'exit' in outcome) process.exit(outcome.exit);
    if (message.id !== undefined) {
      reply(message.id, outcome === undefined ? undefined : numbered(outcome, ordinal));
    }
    for (const next of numbered(scenario.then?.[message.method] ?? [], ordinal)) play(next);
  });
  lines.on('close', () => {
    process.exit(0);
  });
}

if (import.meta.main) {
  const [scenarioFile, logFile] = process.argv.slice(2);
  if (scenarioFile === undefined || logFile === undefined) {
    console.error('usage: fake-codex.ts <scenario.json> <log.jsonl>');
    process.exit(2);
  }
  runFake(scenarioFile, logFile);
}
