import { useState } from 'react';

import { failureSentence, WHEN_RUNNING } from '../../components/index.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { isMergedOnly } from './badges.js';
import { useBoardActions, type BoardSource, type MoveFailure } from './board-data.js';

export const moveSentence = (title: string, { cause }: MoveFailure, toDone: boolean): string =>
  failureSentence(`Couldn't move ${title}${toDone ? ' to Done' : ''}.`, cause, WHEN_RUNNING);

export interface MoveMerged {
  readonly count: number;
  readonly moving: number | undefined;
  run(): Promise<void>;
}

export function useMoveMerged(
  needsMe: readonly BoardCard[],
  sourceOf: (card: BoardCard) => BoardSource | undefined,
  report: (sentence: string) => void,
  clear: () => void,
): MoveMerged {
  const actions = useBoardActions();
  const merged = needsMe.filter(isMergedOnly);
  const [moving, setMoving] = useState<number | undefined>(undefined);
  const run = async (): Promise<void> => {
    setMoving(merged.length);
    try {
      for (const card of merged) {
        const source = sourceOf(card);
        if (source === undefined) continue;
        const failed = await actions.done(source, card.task.id);
        if (failed !== null) {
          report(moveSentence(card.title, failed, true));
          return;
        }
        clear();
      }
    } finally {
      // A refused move's rollback reaches the board one timer tick after the request settles; ending the run sooner unmounts the button for a render.
      setTimeout(() => setMoving(undefined), 0);
    }
  };
  return { count: merged.length, moving, run };
}
