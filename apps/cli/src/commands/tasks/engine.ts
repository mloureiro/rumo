import { localAgents } from '../../agents/shared.js';
import { claimableEngines, engineHost, localEngines } from '../../worker/engines/registry.js';
import type { Context } from '../context.js';

export function agentEngine(ctx: Context, agent: string | undefined): string | undefined {
  return agent === undefined ? undefined : localAgents(ctx.dirs.config)[agent]?.engine;
}

export function noteMissingEngine(ctx: Context, engine: string, say: (line: string) => void): void {
  const reported = claimableEngines(localEngines(engineHost(ctx)));
  if (!reported.includes(engine)) {
    say(`note: this machine has no ${engine}; the task waits for a machine that has it`);
  }
}
