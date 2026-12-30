import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

import type { CliError } from '../../errors.js';
import { writeSecretFile } from '../../profile/files.js';
import { now } from '../../transport/clock.js';
import { ApiError } from '../../transport/errors.js';
import { TransportError } from '../../transport/request.js';
import type { Context } from '../context.js';

const REPEAT_WINDOW_MS = 10 * 60_000;

export interface AttemptKind {
  readonly folder: string;
  readonly newId: () => string;
  readonly isId: (value: unknown) => value is string;
  readonly repeats: (at: string) => string;
}

interface Attempt {
  readonly id: string;
  readonly at: string;
}

function readAttempt(kind: AttemptKind, file: string): Attempt | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<Attempt> | null;
    const id = parsed?.id;
    const at = parsed?.at;
    return kind.isId(id) && typeof at === 'string' ? { id, at } : undefined;
  } catch {
    return undefined;
  }
}

function dropExpired(kind: AttemptKind, directory: string, time: number): void {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries.filter((name) => name.endsWith('.json'))) {
    const file = path.join(directory, entry);
    const attempt = readAttempt(kind, file);
    const live = attempt !== undefined && time - Date.parse(attempt.at) < REPEAT_WINDOW_MS;
    if (!live) rmSync(file, { force: true });
  }
}

function writeAttempt(file: string, id: string, time: number): void {
  const attempt: Attempt = { id, at: new Date(time).toISOString() };
  writeSecretFile(file, `${JSON.stringify(attempt)}\n`);
}

function startAttempt(
  ctx: Context,
  kind: AttemptKind,
  content: readonly unknown[],
): { file: string; id: string; drawn: boolean } {
  const directory = path.join(ctx.dirs.state, kind.folder);
  const key = createHash('sha256').update(JSON.stringify(content)).digest('hex');
  const file = path.join(directory, `${key}.json`);
  const time = now(ctx.rt.env);
  dropExpired(kind, directory, time);
  const earlier = readAttempt(kind, file);
  if (earlier !== undefined) {
    ctx.err(kind.repeats(earlier.at));
    return { file, id: earlier.id, drawn: false };
  }
  const id = kind.newId();
  writeAttempt(file, id, time);
  return { file, id, drawn: true };
}

function renewAttempt(
  ctx: Context,
  kind: AttemptKind,
  attempt: { file: string; id: string },
): void {
  if (readAttempt(kind, attempt.file)?.id !== attempt.id) return;
  try {
    writeAttempt(attempt.file, attempt.id, now(ctx.rt.env));
  } catch {
    // The caller is about to report the unanswered request, which a disk error must not replace.
  }
}

function endAttempt(kind: AttemptKind, attempt: { file: string; id: string }): void {
  if (readAttempt(kind, attempt.file)?.id === attempt.id) {
    rmSync(attempt.file, { force: true });
  }
}

export function isUnanswered(error: unknown): error is CliError {
  return error instanceof TransportError || (error instanceof ApiError && error.status >= 500);
}

export async function attemptOnce<T>(
  ctx: Context,
  kind: AttemptKind,
  content: readonly unknown[],
  send: (id: string) => Promise<T>,
): Promise<T> {
  const attempt = startAttempt(ctx, kind, content);
  try {
    const answer = await send(attempt.id);
    endAttempt(kind, attempt);
    return answer;
  } catch (error) {
    // A refused repeat says nothing of the earlier try, which may have been stored.
    const nothingStored =
      attempt.drawn && error instanceof ApiError && error.status >= 400 && error.status < 500;
    if (isUnanswered(error)) renewAttempt(ctx, kind, attempt);
    else if (nothingStored) endAttempt(kind, attempt);
    throw error;
  }
}
