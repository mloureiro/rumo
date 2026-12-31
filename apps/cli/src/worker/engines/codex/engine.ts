import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

import { CliError } from '../../../errors.js';
import { shellQuote } from '../../shell-quote.js';
import type { Engine, EngineHost, EngineRunInput, PreparedRun } from '../engine.js';
import { ProgramMissingError } from '../errors.js';
import { codexAttachCommand } from './attach.js';
import { codexFailureReason } from './failure.js';
import { probeCodex } from './probe.js';
import { CODEX_PROGRAM } from './program.js';
import {
  CLOSE_GRACE_MS,
  FORK_REFUSED,
  INTERRUPT_GRACE_MS,
  startCodexRun,
  type RunTiming,
} from './run.js';
import { removeToolRules, toolRulesFile, toolRulesOf, writeToolRules } from './tool-rules.js';
import { writableRootsFor } from './writable-roots.js';

const DEFAULT_TIMING: RunTiming = {
  closeGraceMs: CLOSE_GRACE_MS,
  interruptGraceMs: INTERRUPT_GRACE_MS,
};

function onPath(program: string, searchPath: string | undefined): boolean {
  return (searchPath ?? '')
    .split(path.delimiter)
    .filter((directory) => directory !== '')
    .some((directory) => {
      const candidate = path.join(directory, program);
      try {
        if (!statSync(candidate).isFile()) return false;
        accessSync(candidate, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

function prepareRun(input: EngineRunInput, host: EngineHost, timing: RunTiming): PreparedRun {
  if (input.plan.kind === 'fork') throw new CliError(FORK_REFUSED);
  if (!onPath(CODEX_PROGRAM, input.env.PATH)) {
    throw new ProgramMissingError(
      (machine) =>
        `Codex is not installed on ${machine}. Install it and sign in with \`codex login\`, then Retry.`,
    );
  }
  const rules = input.agent === undefined ? null : toolRulesOf(input.agent, input.home);
  const rulesFile = rules === null ? null : toolRulesFile(input.runDir, input.task);
  if (rules !== null && rulesFile !== null) writeToolRules(rulesFile, rules);
  const settings = {
    hookCommand:
      rulesFile === null ? input.hookCommand : `${input.hookCommand} ${shellQuote(rulesFile)}`,
    writableRoots: writableRootsFor({
      cwd: input.cwd,
      runDir: input.runDir,
      stateDir: host.stateDir,
    }),
  };
  return {
    start: (onEvent) => startCodexRun({ input, host, settings, timing, onEvent }),
    cleanup: () => {
      if (rulesFile !== null) removeToolRules(rulesFile);
    },
  };
}

export function createCodexEngine(host: EngineHost, timing: RunTiming = DEFAULT_TIMING): Engine {
  return {
    value: 'codex',
    labels: { name: 'Codex', program: CODEX_PROGRAM, session: 'Codex thread' },
    usage: null,
    probe: () => probeCodex(host.rt.exec),
    newSessionId: () => null,
    prepare: (input) => prepareRun(input, host, timing),
    failureReason: codexFailureReason,
    attachCommand: codexAttachCommand,
    skillRoots: () => ({
      user: path.join(host.rt.homedir, '.agents'),
      project: (directory) => path.join(directory, '.agents'),
    }),
  };
}
