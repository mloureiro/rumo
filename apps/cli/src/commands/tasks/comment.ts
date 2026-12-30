import { addNoteRoute } from '@rumo/contract';

import { UsageError } from '../../errors.js';
import { readNoteFile } from '../../input/note-file.js';
import { textOf } from '../../input/text.js';
import { digestOf, recordSaid } from '../../worker/said.js';
import type { Context } from '../context.js';
import { sendOnce } from './note-attempt.js';
import { sealedNote, sealedSuggestion } from './notes.js';
import { confirm, resolveTask, session, taskLink } from './support.js';

export interface CommentOptions {
  readonly suggest?: string;
  readonly suggestFile?: string;
}

export async function runComment(
  ctx: Context,
  input: string,
  words: readonly string[],
  options: CommentOptions,
): Promise<void> {
  const misplaced = /^(--suggest(?:-file)?)(?:=|$)/.exec(words[0] ?? '')?.[1];
  if (misplaced !== undefined) {
    throw new UsageError(
      `${misplaced} goes before the task: rumo comment ${misplaced} "<${misplaced === '--suggest' ? 'reply' : 'path'}>" <task> <text...>`,
    );
  }
  if (options.suggest !== undefined && options.suggestFile !== undefined) {
    throw new UsageError('give --suggest or --suggest-file, not both');
  }
  const text = await textOf(ctx.rt, words);
  const suggestion =
    options.suggestFile === undefined
      ? options.suggest
      : readNoteFile(options.suggestFile, ctx.rt.platform);
  const s = await session(ctx);
  const id = await resolveTask(ctx, s, input);
  const note = await sealedNote(s.keys, id, 'agent', 'comment', text);
  const reply = suggestion === '' ? undefined : suggestion;
  const sealedReply =
    reply === undefined ? {} : { suggestion: await sealedSuggestion(s.keys, id, reply) };
  const content = JSON.stringify([text, reply ?? null]);
  await sendOnce(ctx, s, { kind: 'comment', task: id, content }, (key) =>
    s.command(addNoteRoute, {
      id,
      author: 'agent',
      kind: 'comment',
      body: note.body,
      preview: note.preview,
      ...sealedReply,
      ...key,
    }),
  );
  if (ctx.inRun && id === ctx.runTask) {
    recordSaid(ctx.dirs.run, id, { kind: 'comment', digest: digestOf(text) });
  }
  confirm(ctx, `commented on ${id}  ${taskLink(s, id)}`);
}
