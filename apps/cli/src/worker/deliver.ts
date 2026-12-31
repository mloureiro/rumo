import {
  addNoteRoute,
  failRoute,
  getTaskRoute,
  pauseRoute,
  stoppedRoute,
  updateTaskRoute,
  waitRoute,
  type WireTask,
} from '@rumo/contract';

import { sealedNote } from '../commands/tasks/notes.js';
import { ApiError } from '../transport/errors.js';
import type { Session } from '../transport/session.js';
import type { WatchStore } from '../watch/store.js';
import type { KeptEnd, KeptNote, RunOutbox } from './outbox.js';
import { parkPlan } from './park.js';

export interface DeliverDeps {
  readonly session: Session;
  readonly outbox: Pick<RunOutbox, 'list' | 'remove'>;
  readonly watches: WatchStore;
  readonly now: () => number;
  readonly log: (line: string) => void;
}

export interface DeliverOptions {
  readonly unfinishedRun?: { readonly run: string | undefined };
}

export type EndOutcome = 'sent' | 'superseded' | 'refused';

export interface Delivery {
  readonly left: number;
  readonly end?: EndOutcome | undefined;
  readonly task: WireTask | null;
  readonly failure?: unknown;
}

const TRY_AGAIN_STATUSES: readonly number[] = [401, 408, 412, 429];

function isFinal(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    !TRY_AGAIN_STATUSES.includes(error.status)
  );
}

const describe = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const repeatKey = (s: Session, noteId: string): { noteId?: string } =>
  s.supports('message-note-id') ? { noteId } : {};

async function sendNote(s: Session, task: string, note: Omit<KeptNote, 'kind' | 'at'>) {
  await s.command(addNoteRoute, {
    id: task,
    author: note.author,
    kind: 'comment',
    body: note.body,
    preview: note.preview,
    ...(note.suggestion === undefined ? {} : { suggestion: note.suggestion }),
    ...repeatKey(s, note.noteId),
  });
}

async function park(deps: DeliverDeps, task: string, fence: { run?: string }): Promise<boolean> {
  const defs = deps.watches.list(task).defs;
  if (defs.length === 0 && deps.watches.events(task).length === 0) return false;
  const s = deps.session;
  const plan = parkPlan(defs, new Date(deps.now()));
  const note = await sealedNote(s.keys, task, 'agent', 'comment', plan.text);
  try {
    await s.command(waitRoute, {
      id: task,
      ...fence,
      body: note.body,
      preview: note.preview,
      wakeAt: plan.wakeAt.toISOString(),
      check: plan.check,
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 409)) {
      deps.log(`WARN the board did not park the task on its watches: ${error.message}`);
      return false;
    }
    throw error;
  }
  deps.log(`the task waits for its watches: ${plan.text}`);
  return true;
}

async function sendEnd(
  deps: DeliverDeps,
  task: string,
  end: KeptEnd,
  after: WireTask,
): Promise<EndOutcome> {
  const s = deps.session;
  if (after.closed || after.status !== 'running' || after.run !== end.run) {
    deps.log('the board had moved on: the end of the run was not reported');
    return 'superseded';
  }
  const fence = end.run === undefined ? {} : { run: end.run };
  if (end.how !== 'finish') {
    const route = end.how === 'fail' ? failRoute : end.how === 'pause' ? pauseRoute : stoppedRoute;
    await s.command(route, {
      id: task,
      ...fence,
      body: end.report.body,
      preview: end.report.preview,
    });
    return 'sent';
  }
  if (await park(deps, task, fence)) return 'sent';
  if (end.notDone !== undefined) {
    try {
      await sendNote(s, task, { author: 'system', ...end.notDone });
    } catch (error) {
      if (!isFinal(error)) throw error;
      deps.log(`WARN the auto-done note was not posted: ${describe(error)}`);
    }
  }
  await s.command(updateTaskRoute, { id: task, ...fence, status: 'needs-me' });
  return 'sent';
}

export async function deliverKept(
  deps: DeliverDeps,
  task: string,
  options: DeliverOptions = {},
): Promise<Delivery> {
  let read: WireTask | null = null;
  let outcome: EndOutcome | undefined;
  let failure: unknown;
  let answered = 0;
  const entries = deps.outbox.list(task);
  for (const entry of entries) {
    const { message } = entry;
    if (
      message.kind === 'end' &&
      options.unfinishedRun !== undefined &&
      message.run === options.unfinishedRun.run
    ) {
      continue;
    }
    try {
      if (message.kind === 'note') await sendNote(deps.session, task, message);
      else {
        read = await deps.session.query(getTaskRoute, { id: task });
        outcome = await sendEnd(deps, task, message, read);
      }
    } catch (error) {
      const what =
        message.kind === 'end'
          ? 'reporting the end failed'
          : message.author === 'agent'
            ? 'the reply was not posted'
            : 'could not add the note';
      deps.log(`WARN ${what}: ${describe(error)}`);
      if (!isFinal(error)) {
        failure = error;
        break;
      }
      if (message.kind === 'end') {
        outcome = error.status === 404 ? 'superseded' : 'refused';
      }
    }
    answered += 1;
    try {
      deps.outbox.remove(entry);
    } catch (error) {
      deps.log(`WARN a message that was dealt with could not be removed: ${describe(error)}`);
    }
  }
  return {
    left: entries.length - answered,
    ...(outcome === undefined ? {} : { end: outcome }),
    task: read,
    ...(failure === undefined ? {} : { failure }),
  };
}
