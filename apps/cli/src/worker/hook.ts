import path from 'node:path';

import { taskId } from '@rumo/contract';

import type { Context } from '../commands/context.js';
import { createRunRecords } from '../dispatch/run-record.js';
import { isRecord } from '../domain/values.js';
import { ReportedFailure } from '../errors.js';
import { now as clockNow } from '../transport/clock.js';
import { decideToolCall, decodeToolRules } from './engines/codex/tool-rules.js';
import { createWorktreeLocks } from './worktree-locks.js';

const EXIT_BLOCKED = 2;

export interface HookInput {
  readonly cwd: string | null;
}

export function parseHookInput(text: string): HookInput {
  try {
    const parsed: unknown = JSON.parse(text);
    const cwd = isRecord(parsed) ? parsed.cwd : undefined;
    return { cwd: typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : null };
  } catch {
    return { cwd: null };
  }
}

function forThisRun(ctx: Context, dir: string, task: string): boolean {
  if (!ctx.inRun) return true;
  return ctx.runTask === task && path.resolve(ctx.dirs.run) === path.resolve(dir);
}

function enforce(ctx: Context, encodedRules: string, stdin: string): void {
  const payload: unknown = JSON.parse(stdin);
  if (!isRecord(payload)) throw new Error('the hook input is not an object');
  if (payload.hook_event_name !== 'PreToolUse') return;
  if (typeof payload.tool_name !== 'string') throw new Error('the hook input names no tool');
  const reason = decideToolCall(
    decodeToolRules(encodedRules),
    payload.tool_name,
    payload.tool_input,
  );
  if (reason === null) return;
  ctx.out(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }),
  );
}

export async function runHook(ctx: Context, args: readonly string[]): Promise<void> {
  const [, , encodedRules] = args;
  try {
    const [dir, task] = args;
    if (dir === undefined || task === undefined)
      throw new Error('usage: internal hook <run dir> <task>');
    if (!path.isAbsolute(dir) || !taskId.safeParse(task).success) {
      throw new Error('the run directory must be absolute and the task id valid');
    }
    if (!forThisRun(ctx, dir, task)) {
      if (encodedRules !== undefined) throw new Error('the hook was called for another run');
      return;
    }
    const records = createRunRecords(dir);
    records.touchActive(task, new Date(clockNow(ctx.rt.env)));
    const stdin = await ctx.rt.readStdin();
    const { cwd } = parseHookInput(stdin);
    if (cwd !== null) {
      if (records.lastCwd(task) !== cwd) {
        await createWorktreeLocks(ctx.dirs.state, ctx.rt.exec).hold(task, cwd);
      }
      records.writeCwd(task, cwd);
    }
    if (encodedRules !== undefined) enforce(ctx, encodedRules, stdin);
  } catch (error) {
    ctx.err(`rumo internal hook: ${error instanceof Error ? error.message : String(error)}`);
    if (encodedRules !== undefined) throw new ReportedFailure(EXIT_BLOCKED);
  }
}
