import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

import { fileUsageStore } from '../../rate-limit.js';
import type {
  Engine,
  EngineEvent,
  EngineHost,
  EngineRun,
  EngineRunInput,
  PreparedRun,
  ProcessStarter,
} from '../engine.js';
import { claudeAttachArguments } from './attach.js';
import { openChannel } from './channel.js';
import { claudeFailureReason, profileFailureReason } from './failure.js';
import { claudeArguments } from './invocation.js';
import { endpointEnvironment } from './profile-environment.js';
import { profileEngineValue, type EndpointProfile } from './profiles.js';
import { probeClaude } from './probe.js';
import { CLAUDE_PROGRAM as PROGRAM } from './program.js';
import { claudeSkillRoots } from './skills.js';
import { createClaudeTranslator } from './translate.js';

export const usageFile = (stateDir: string): string => path.join(stateDir, 'usage.json');

const defaultStarter: ProcessStarter = (args, options) =>
  spawn(PROGRAM, [...args], {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

function startRun(
  args: readonly string[],
  input: EngineRunInput,
  environment: Record<string, string | undefined>,
  host: EngineHost,
  onEvent: (event: EngineEvent) => void,
): EngineRun {
  const child = (host.start ?? defaultStarter)(
    // claude echoes a stdin message with its uuid only once it took it into the conversation; a message it queued and then dropped on an interrupt is never echoed.
    ['--replay-user-messages', ...args],
    {
      cwd: input.cwd,
      env: {
        ...environment,
        // Print mode kills background work 10 minutes after the last turn; 0 waits for it.
        CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0',
      },
    },
  );
  const channel = openChannel(child);
  const exited = new Promise<{ code: number | null; spawnError: Error | null }>((resolve) => {
    child.once('error', (error) => {
      resolve({ code: null, spawnError: error });
    });
    child.once('close', (code) => {
      resolve({ code, spawnError: null });
    });
  });
  const translate = createClaudeTranslator();
  const lines = readline.createInterface({ input: child.stdout as NodeJS.ReadableStream });
  const drained = new Promise<void>((resolve) => {
    lines.on('close', resolve);
  });
  lines.on('line', (line) => {
    onEvent({ kind: 'output', line });
    for (const event of translate(line)) onEvent(event);
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    onEvent({ kind: 'diagnostic', line: chunk.toString('utf8') });
  });
  return { channel, processGroup: child.pid, exited, drained };
}

function prepareRun(
  input: EngineRunInput,
  host: EngineHost,
  profile: EndpointProfile | undefined,
): PreparedRun {
  const environment = profile === undefined ? input.env : endpointEnvironment(input.env, profile);
  const agentsPath = path.join(input.runDir, `${input.task}.agents`);
  const invocation = claudeArguments({
    run: input.plan,
    model: input.model,
    effort: input.effort,
    hookCommand: input.hookCommand,
    rules: input.rules,
    home: input.home,
    agent: input.agent,
    agentsPath,
  });
  if (invocation.agentsFile !== undefined) {
    mkdirSync(input.runDir, { recursive: true, mode: 0o700 });
    writeFileSync(invocation.agentsFile.path, invocation.agentsFile.content, { mode: 0o600 });
  }
  return {
    start: (onEvent) => startRun(invocation.args, input, environment, host, onEvent),
    cleanup: () => {
      rmSync(agentsPath, { force: true });
    },
  };
}

export function createClaudeEngine(host: EngineHost, profile?: EndpointProfile): Engine {
  return {
    value: profile === undefined ? 'claude' : profileEngineValue(profile.name),
    labels: { name: 'Claude Code', program: PROGRAM, session: 'Claude session' },
    usage: profile === undefined ? fileUsageStore(usageFile(host.stateDir)) : null,
    probe: () => probeClaude(host.rt.exec),
    newSessionId: () => randomUUID(),
    prepare: (input) => prepareRun(input, host, profile),
    failureReason: profile === undefined ? claudeFailureReason : profileFailureReason(profile),
    attachCommand: (sessionId, options) =>
      profile === undefined
        ? { program: PROGRAM, args: claudeAttachArguments(sessionId, options) }
        : {
            refused: `This task runs on endpoint profile ${profile.name}; attaching opens Claude Code at Anthropic, which would resume the session on another endpoint. Answer the task on the board to resume it there.`,
          },
    skillRoots: () => claudeSkillRoots(host.rt),
  };
}
