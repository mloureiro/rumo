import { useEffect, useRef } from 'react';

import { useCreateAttempt } from '../../../drafts/index.js';
import { textHash } from '../../../storage/index.js';
import { replyDraftName } from '../compose.js';
import type { ThreadEntry } from '../task-model.js';

export type MessageIntent = 'deliver' | 'comment' | 'stop';

export interface MessageAttempts {
  sending(
    intent: MessageIntent,
    call: (text: string, noteId: string) => Promise<boolean>,
  ): (text: string) => Promise<boolean>;
  drop(): void;
}

export function useMessageAttempt(box: {
  readonly taskId: string;
  readonly thread: readonly ThreadEntry[];
  readonly held: boolean;
  readonly text: string;
  readonly clear: () => void;
  readonly dismiss: () => void;
}): MessageAttempts {
  const attempts = useCreateAttempt(replyDraftName(box.taskId));
  const { thread, held } = box;

  const arrived = (): void => {
    const attempt = attempts.current();
    if (attempt === null || !thread.some(({ note }) => note.id === attempt.id)) return;
    if (attempt.content?.endsWith(`:${textHash(box.text)}`) === true) box.clear();
    attempts.end();
    box.dismiss();
  };
  const latest = useRef(arrived);
  latest.current = arrived;
  useEffect(() => {
    if (!held) latest.current();
  }, [thread, held]);

  return {
    sending: (intent, call) => async (text) => {
      const { id } = attempts.begin(`${intent}:${textHash(text)}`);
      const done = await call(text, id);
      // A box opened again since may hold a later try.
      if (done && attempts.current()?.id === id) attempts.end();
      return done;
    },
    drop: () => {
      if (attempts.current() !== null) box.dismiss();
      attempts.end();
    },
  };
}
