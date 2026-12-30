import { randomUUID } from 'node:crypto';

import { noteId } from '@rumo/contract';

import { localTime } from '../../domain/time.js';
import { CliError } from '../../errors.js';
import type { Session } from '../../transport/session.js';
import type { Context } from '../context.js';
import { attemptOnce, isUnanswered, type AttemptKind } from './attempt.js';

export type MessageKind = 'deliver' | 'reply' | 'stop' | 'comment' | 'polish';

export interface Message {
  readonly kind: MessageKind;
  readonly task: string;
  readonly content: string;
}

const NOTE_ATTEMPTS: AttemptKind = {
  folder: 'note-attempts',
  newId: randomUUID,
  isId: (value): value is string => noteId.safeParse(value).success,
  repeats: (at) =>
    `rumo: the same message got no answer at ${localTime(new Date(at))}, so this repeats that one and it is written once`,
};

export async function sendOnce<T>(
  ctx: Context,
  s: Session,
  message: Message,
  send: (key: { noteId?: string }) => Promise<T>,
): Promise<T> {
  const takesId = s.supports('message-note-id');
  try {
    return takesId && !ctx.dryRun
      ? await attemptOnce(ctx, NOTE_ATTEMPTS, [message.kind, message.task, message.content], (id) =>
          send({ noteId: id }),
        )
      : await send({});
  } catch (error) {
    if (!isUnanswered(error)) throw error;
    const next = takesId
      ? 'Run the same command again within 10 minutes: it is written once.'
      : `Look at the thread with "rumo show ${message.task}" before you run it again.`;
    throw new CliError(`${error.message}. It may have been written. ${next}`, error.exitCode);
  }
}
