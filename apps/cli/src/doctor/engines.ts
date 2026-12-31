import type { DoctorResult } from '@rumo/contract';

import type { Context } from '../commands/context.js';
import { claudeFamily } from '../worker/engines/claude/family.js';
import { codexFamily } from '../worker/engines/codex/family.js';
import { probeRange } from '../worker/engines/codex/probe.js';
import { CODEX_PINNED } from '../worker/engines/codex/program.js';
import type { EngineFamily, EngineProbe } from '../worker/engines/engine.js';
import { engineHost } from '../worker/engines/registry.js';
import { pass, problem } from './results.js';

async function probed(ctx: Context, family: EngineFamily): Promise<EngineProbe> {
  try {
    return await family.select(null, engineHost(ctx)).probe();
  } catch {
    return { installed: false, version: null };
  }
}

function claudeCheck(found: EngineProbe): DoctorResult {
  if (!found.installed) {
    return problem(
      'worker',
      'warn',
      'Claude Code is not installed, and the worker needs it for Claude tasks',
      'install Claude Code',
    );
  }
  return pass('worker', found.version === null ? 'Claude Code' : `Claude Code ${found.version}`);
}

function codexCheck(found: EngineProbe): DoctorResult {
  if (!found.installed) return pass('worker', 'Codex is not installed (optional)');
  if (found.version === null) {
    return problem(
      'worker',
      'warn',
      'Codex is installed but its version could not be read, so the range this CLI supports is not checked',
      'run `codex --version`',
    );
  }
  const range = probeRange(found.version);
  if (!range.supported) {
    return problem('worker', 'fail', `Codex ${range.problem ?? ''}`, 'run `codex update`');
  }
  if (range.newerThanTested) {
    const tested = CODEX_PINNED.split('.').slice(0, 2).join('.');
    return problem(
      'worker',
      'warn',
      `Codex ${found.version ?? ''} is newer than ${tested}, the version this CLI was tested with; the app-server protocol is experimental`,
      'report a failing task; `codex --version` names the version',
    );
  }
  return pass('worker', `Codex ${found.version ?? ''}`);
}

export async function engineChecks(ctx: Context): Promise<DoctorResult[]> {
  const [claude, codex] = await Promise.all([probed(ctx, claudeFamily), probed(ctx, codexFamily)]);
  return [claudeCheck(claude), codexCheck(codex)];
}
