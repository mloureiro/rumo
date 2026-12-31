import { claimableEngines, engineHost, localEngines } from '../../worker/engines/registry.js';
import type { Context } from '../context.js';

export async function noteMissingEngine(
  ctx: Context,
  engine: string,
  say: (line: string) => void,
): Promise<void> {
  const reported = claimableEngines(await localEngines(engineHost(ctx)));
  if (!reported.includes(engine)) {
    say(`note: this machine has no ${engine}; the task waits for a machine that has it`);
  }
}
