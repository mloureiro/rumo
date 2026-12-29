import { CliError, EXIT, ReportedFailure } from '../errors.js';
import { now } from '../transport/clock.js';
import type { Context } from './context.js';

export function stamp(env: Context['rt']['env'], text: string): string {
  const time = new Date(now(env)).toISOString();
  return text
    .split('\n')
    .map((line) => `${time} ${line}`)
    .join('\n');
}

export function stampLines(ctx: Context): Context {
  return {
    ...ctx,
    out: (line) => {
      ctx.out(stamp(ctx.rt.env, line));
    },
    err: (line) => {
      ctx.err(stamp(ctx.rt.env, line));
    },
  };
}

export async function runStamped(
  ctx: Context,
  run: (ctx: Context) => Promise<void>,
): Promise<void> {
  const stamped = stampLines(ctx);
  try {
    await run(stamped);
  } catch (error) {
    if (error instanceof CliError && error.message === '') throw error;
    stamped.err(`rumo: ${error instanceof Error ? error.message : String(error)}`);
    throw new ReportedFailure(error instanceof CliError ? error.exitCode : EXIT.failure);
  }
}
