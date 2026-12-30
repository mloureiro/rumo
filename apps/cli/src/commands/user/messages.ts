import { replyRoute, sendRoute, stopRoute } from '@rumo/contract';

import { textOf } from '../../input/text.js';
import type { Context } from '../context.js';
import { sendOnce } from '../tasks/note-attempt.js';
import { sealedNote } from '../tasks/notes.js';
import { confirm, resolveTask, session, taskLink } from '../tasks/support.js';
import { asOwner, userCommand } from './support.js';

export async function runReply(
  ctx: Context,
  input: string,
  words: readonly string[],
  options: { resume?: boolean },
): Promise<void> {
  userCommand(ctx, 'reply');
  const text = await textOf(ctx.rt, words);
  const s = await session(ctx);
  const id = await resolveTask(ctx, s, input);
  const message = await sealedNote(s.keys, id, 'user', 'comment', text);
  const resume = options.resume === true;
  const kind = resume ? 'deliver' : 'reply';
  await asOwner(s, id, () =>
    sendOnce(ctx, s, { kind, task: id, content: text }, (key) =>
      s.command(replyRoute, { id, message, resume, ...key }),
    ),
  );
  confirm(ctx, `${resume ? 'replied and resumed' : 'replied on'} ${id}  ${taskLink(s, id)}`);
}

export async function runSend(
  ctx: Context,
  input: string,
  words: readonly string[],
): Promise<void> {
  userCommand(ctx, 'send');
  const text = await textOf(ctx.rt, words);
  const s = await session(ctx);
  const id = await resolveTask(ctx, s, input);
  const message = await sealedNote(s.keys, id, 'user', 'comment', text);
  await asOwner(s, id, () =>
    sendOnce(ctx, s, { kind: 'deliver', task: id, content: text }, (key) =>
      s.command(sendRoute, { id, message, ...key }),
    ),
  );
  confirm(ctx, `sent to the agent on ${id}  ${taskLink(s, id)}`);
}

export async function runStop(
  ctx: Context,
  input: string,
  words: readonly string[],
): Promise<void> {
  userCommand(ctx, 'stop');
  const text = words.length === 0 ? undefined : await textOf(ctx.rt, words);
  const s = await session(ctx);
  const id = await resolveTask(ctx, s, input);
  let resumes = false;
  if (text === undefined) {
    await asOwner(s, id, () => s.command(stopRoute, { id }));
  } else {
    const message = await sealedNote(s.keys, id, 'user', 'comment', text);
    const stopped = await asOwner(s, id, () =>
      sendOnce(ctx, s, { kind: 'stop', task: id, content: text }, (key) =>
        s.command(stopRoute, { id, message, ...key }),
      ),
    );
    resumes = stopped?.status === 'todo';
  }
  const outcome = resumes ? `sent to the agent on ${id}, which resumes with it` : `stopped ${id}`;
  confirm(ctx, `${outcome}  ${taskLink(s, id)}`);
}
