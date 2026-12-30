import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

import { noteId } from '@rumo/contract';

import { localTime } from '../../domain/time.js';
import { CliError } from '../../errors.js';
import { writeSecretFile } from '../../profile/files.js';
import { now } from '../../transport/clock.js';
import { ApiError } from '../../transport/errors.js';
import { TransportError } from '../../transport/request.js';
import type { Session } from '../../transport/session.js';
import type { Context } from '../context.js';

const REPEAT_WINDOW_MS = 10 * 60_000;

export type MessageKind = 'deliver' | 'reply' | 'stop' | 'comment' | 'polish';

export interface Message {
  readonly kind: MessageKind;
  readonly task: string;
  readonly content: string;
}

interface Attempt {
  readonly id: string;
  readonly at: string;
}

function readAttempt(file: string): Attempt | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<Attempt> | null;
    const id = noteId.safeParse(parsed?.id);
    const at = parsed?.at;
    return id.success && typeof at === 'string' ? { id: id.data, at } : undefined;
  } catch {
    return undefined;
  }
}

function dropExpired(directory: string, time: number): void {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries.filter((name) => name.endsWith('.json'))) {
    const file = path.join(directory, entry);
    const attempt = readAttempt(file);
    const live = attempt !== undefined && time - Date.parse(attempt.at) < REPEAT_WINDOW_MS;
    if (!live) rmSync(file, { force: true });
  }
}

function startAttempt(ctx: Context, message: Message): { file: string; id: string } {
  const directory = path.join(ctx.dirs.state, 'note-attempts');
  const key = createHash('sha256')
    .update(JSON.stringify([message.kind, message.task, message.content]))
    .digest('hex');
  const file = path.join(directory, `${key}.json`);
  const time = now(ctx.rt.env);
  dropExpired(directory, time);
  const earlier = readAttempt(file);
  if (earlier !== undefined) {
    ctx.err(
      `rumo: the same message got no answer at ${localTime(new Date(earlier.at))}, so this repeats that one and it is written once`,
    );
    return { file, id: earlier.id };
  }
  const attempt: Attempt = { id: randomUUID(), at: new Date(time).toISOString() };
  writeSecretFile(file, `${JSON.stringify(attempt)}\n`);
  return { file, id: attempt.id };
}

function endAttempt(attempt: { file: string; id: string } | undefined): void {
  if (attempt !== undefined && readAttempt(attempt.file)?.id === attempt.id) {
    rmSync(attempt.file, { force: true });
  }
}

function isUnanswered(error: unknown): error is CliError {
  return error instanceof TransportError || (error instanceof ApiError && error.status >= 500);
}

export async function sendOnce<T>(
  ctx: Context,
  s: Session,
  message: Message,
  send: (key: { noteId?: string }) => Promise<T>,
): Promise<T> {
  const takesId = s.supports('message-note-id');
  const attempt = takesId && !ctx.dryRun ? startAttempt(ctx, message) : undefined;
  try {
    const answer = await send(attempt === undefined ? {} : { noteId: attempt.id });
    endAttempt(attempt);
    return answer;
  } catch (error) {
    if (isUnanswered(error)) {
      const next = takesId
        ? 'Run the same command again within 10 minutes: it is written once.'
        : `Look at the thread with "rumo show ${message.task}" before you run it again.`;
      throw new CliError(`${error.message}. It may have been written. ${next}`, error.exitCode);
    }
    if (error instanceof ApiError && error.status >= 400) endAttempt(attempt);
    throw error;
  }
}
