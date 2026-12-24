import { useState } from 'react';

import { failureSentence } from '../../components/index.js';
import {
  cardUid,
  sealPromptAsUser,
  type BoardCard,
  type OpenedPrompt,
} from '../../tasks/card-model.js';
import { ServerUnavailable } from '../../transport/client.js';
import { usePromptOf } from '../board/board-data.js';
import type { SourceData } from '../board/BoardSources.js';
import {
  DISCARD_LEAD,
  MOVE_LEAD,
  REOPEN_LEAD,
  START_LEAD,
  TAKE_BACK_LEAD,
  useListActions,
} from './list-actions.js';
import type { ListKey } from './list-filter.js';
import { groupOf } from './list-groups.js';
import { neighboursOf, type Anchors } from './list-reorder.js';
import { GROUP_WORDS } from './list-words.js';
import { useMarkSeen } from './proposal-seen.js';
import { reorderRowOf } from './use-group-reorder.js';
import type { useListWrites, Leaving } from './use-list-writes.js';

interface Pending {
  readonly card: BoardCard;
  readonly source: SourceData;
  readonly prompt: OpenedPrompt;
}

export interface ListCommands {
  readonly pending: Pending | null;
  cancelStart(): void;
  openStart(card: BoardCard): void;
  start(text: string, anyway?: boolean): void;
  discard(card: BoardCard): void;
  moveToTodo(card: BoardCard): void;
  moveAmong(card: BoardCard, status: 'todo' | 'backlog', anchors: Anchors): void;
  reopen(card: BoardCard): void;
  takeBack(card: BoardCard): void;
}

export function useListCommands(
  context: Pick<ReturnType<typeof useListWrites>, 'run' | 'leave' | 'announce'> & {
    readonly now: number;
    readonly sourceOf: (card: BoardCard) => SourceData | undefined;
    readonly cardsOf: (key: ListKey) => readonly BoardCard[];
  },
): ListCommands {
  const { now, sourceOf, cardsOf, run, leave, announce } = context;
  const promptOf = usePromptOf();
  const markSeen = useMarkSeen();
  const actions = useListActions();
  const [pending, setPending] = useState<Pending | null>(null);

  const leavingOf = (card: BoardCard, group: ListKey, action: string): Leaving => ({
    uid: cardUid(card),
    group,
    action,
    index: cardsOf(group).findIndex((other) => cardUid(other) === cardUid(card)),
  });

  const write = (
    card: BoardCard,
    lead: string,
    task: (source: SourceData) => Promise<string | null>,
  ): void => {
    void run(cardUid(card), async () => {
      const source = sourceOf(card);
      return source === undefined ? failureSentence(lead, new ServerUnavailable()) : task(source);
    });
  };

  const anchorsOf = (card: BoardCard, group: ListKey): Anchors =>
    neighboursOf(
      cardsOf(group).map((other) => reorderRowOf(other, now)),
      cardUid(card),
    );

  const openStart = (card: BoardCard): void => {
    write(card, START_LEAD, async (source) => {
      const prompt = await promptOf(source, card).catch(() => null);
      if (prompt === null) return 'The prompt could not be opened.';
      markSeen(source, [card.task.id]).catch(() => undefined);
      setPending({ card, source, prompt });
      return null;
    });
  };

  const start = (text: string, anyway = false): void => {
    if (pending === null) return;
    const { card, source, prompt } = pending;
    setPending(null);
    const leaving = leavingOf(card, 'proposals', 'start');
    const anchors = anchorsOf(card, 'proposals');
    leave(leaving);
    write(card, START_LEAD, async () => {
      try {
        const startInput = await sealPromptAsUser(source.keys, card.task.id, prompt.shape, text);
        const failure = anyway
          ? await actions.startAnyway(source, card.task.id, startInput)
          : await actions.move(source, { id: card.task.id, status: 'todo', startInput });
        if (failure === null) {
          announce(card, leaving, {
            text: 'started. It is in Todo.',
            href: null,
            undo: () => actions.move(source, { id: card.task.id, status: 'backlog', ...anchors }),
          });
        }
        return failure;
      } catch (error) {
        return failureSentence(START_LEAD, error);
      }
    });
  };

  const discard = (card: BoardCard): void => {
    const leaving = leavingOf(card, 'proposals', 'discard');
    const anchors = anchorsOf(card, 'proposals');
    leave(leaving);
    write(card, DISCARD_LEAD, async (source) => {
      const failure = await actions.close(source, card.task.id);
      if (failure === null) {
        announce(card, leaving, {
          text: 'discarded. It is in Closed.',
          href: null,
          undo: () => actions.reopen(source, card, anchors),
        });
      }
      return failure;
    });
  };

  const moveToTodo = (card: BoardCard): void => {
    const leaving = leavingOf(card, 'backlog', 'move');
    const anchors = anchorsOf(card, 'backlog');
    leave(leaving);
    write(card, MOVE_LEAD, async (source) => {
      const failure = await actions.move(source, { id: card.task.id, status: 'todo' });
      if (failure === null) {
        announce(card, leaving, {
          text:
            card.task.next === 'resume'
              ? 'moved to Todo. It is at the top of Todo, resuming.'
              : 'moved to Todo.',
          href: null,
          undo: () => actions.move(source, { id: card.task.id, status: 'backlog', ...anchors }),
        });
      }
      return failure;
    });
  };

  const moveAmong = (card: BoardCard, status: 'todo' | 'backlog', anchors: Anchors): void => {
    write(card, MOVE_LEAD, (source) =>
      actions.move(source, { id: card.task.id, status, ...anchors }),
    );
  };

  const reopen = (card: BoardCard): void => {
    const leaving = leavingOf(card, 'closed', 'reopen');
    leave(leaving);
    write(card, REOPEN_LEAD, async (source) => {
      const failure = await actions.reopenClosed(source, card);
      if (failure === null) {
        const landing = groupOf({ ...card, task: { ...card.task, closed: false } });
        announce(card, leaving, {
          text: `reopened. It is in ${GROUP_WORDS[landing].name}.`,
          href: `/tasks/${card.task.id}`,
          undo: null,
        });
      }
      return failure;
    });
  };

  const takeBack = (card: BoardCard): void => {
    leave(leavingOf(card, 'running', 'take-back'));
    write(card, TAKE_BACK_LEAD, (source) => actions.takeBack(source, card.task.id));
  };

  return {
    pending,
    cancelStart: () => setPending(null),
    openStart,
    start,
    discard,
    moveToTodo,
    moveAmong,
    reopen,
    takeBack,
  };
}
