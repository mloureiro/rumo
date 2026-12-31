import { randomUUID } from 'node:crypto';

import { effectiveEngine, sameEngine } from '@rumo/contract';

import type { OpenNote, OpenTask } from '../commands/tasks/open.js';
import { freshPrompt, resumePrompt, type Handed } from './prompt.js';
import type { SessionStore } from './sessions.js';

export interface ForkParent {
  readonly id: string;
  readonly sessionId: string | null;
  readonly engine?: string | null | undefined;
}

export type RunPlan =
  | { readonly kind: 'fresh'; readonly sessionId: string | null; readonly prompt: Handed }
  | {
      readonly kind: 'fork';
      readonly sessionId: string | null;
      readonly fromSessionId: string;
      readonly parent: string;
    }
  | { readonly kind: 'resume'; readonly sessionId: string; readonly prompt: Handed }
  | { readonly kind: 'blocked'; readonly reason: string };

const UNREADABLE_NOTE =
  "A note in this task's thread could not be decrypted with this machine's data key and this run would have handed it to the agent, so it was not run. Check the data key, or use Re-run fresh.";

export function planRun(input: {
  readonly task: OpenTask;
  readonly input: string;
  readonly notes: readonly OpenNote[];
  readonly sessions: SessionStore;
  readonly lastStart?: string | null;
  readonly parent?: ForkParent | undefined;
  readonly newSessionId?: () => string | null;
  readonly session?: string;
}): RunPlan {
  const { task, sessions } = input;
  const make = input.newSessionId ?? randomUUID;
  const session = input.session ?? 'Claude session';
  const wire = task.wire;
  if (wire.next === 'resume' && wire.sessionId !== null) {
    if (!sessions.has(task.id, wire.sessionId)) {
      return {
        kind: 'blocked',
        reason: `The board asks to resume ${session} ${wire.sessionId}, which this machine did not record for this task, so the run was not started. Use Re-run fresh to start over.`,
      };
    }
    const prompt = resumePrompt(task.id, input.notes, input.lastStart);
    if (prompt.unreadable) return { kind: 'blocked', reason: UNREADABLE_NOTE };
    return { kind: 'resume', sessionId: wire.sessionId.toLowerCase(), prompt };
  }
  if (wire.forkOf !== undefined) {
    const blocked = (why: string): RunPlan => ({
      kind: 'blocked',
      reason: `This task was forked from task ${wire.forkOf}, ${why}, so there is no session to continue and the run was not started. Close it, or fork the task you want to continue again.`,
    });
    const { parent } = input;
    if (parent === undefined) return blocked('which is not on the board any more');
    if (parent.id !== wire.forkOf) return blocked('but the board answered with another task');
    if (!sameEngine(parent.engine, wire.engine)) {
      return blocked(
        `which runs on ${effectiveEngine(parent.engine)} while this task runs on ${effectiveEngine(wire.engine)}, and a session never moves to another engine`,
      );
    }
    if (parent.sessionId === null) return blocked(`which has no ${session}`);
    if (!sessions.has(parent.id, parent.sessionId)) {
      return blocked(
        'whose session this machine did not record, and a fork runs where its parent ran',
      );
    }
    return {
      kind: 'fork',
      sessionId: make(),
      fromSessionId: parent.sessionId.toLowerCase(),
      parent: parent.id,
    };
  }
  const prompt = freshPrompt(task.id, input.input, input.notes, input.lastStart);
  if (prompt.unreadable) return { kind: 'blocked', reason: UNREADABLE_NOTE };
  return { kind: 'fresh', sessionId: make(), prompt };
}
