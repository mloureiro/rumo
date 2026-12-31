import {
  configureClientTaskRoute,
  moveClientTaskRoute,
  setClosedClientTaskRoute,
  startAnywayClientTaskRoute,
} from '@rumo/contract';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

import { callRoute } from '../../auth/api.js';
import { failureSentence, useToasts, WHEN_RUNNING } from '../../components/index.js';
import { usePromptOf, useTaskWrite, type BoardSource } from '../board/board-data.js';
import { boxLabel, boxOf, todoLandingOf, type BoxGroups } from '../board/boxes.js';
import { useMarkSeen } from '../list/proposal-seen.js';
import { featuresOf, useServers } from '../../servers/index.js';
import {
  cardUid,
  sealPromptAsUser,
  type BoardCard,
  type OpenedPrompt,
} from '../../tasks/card-model.js';
import { tasksKey } from '../../tasks/task-list.js';
import { useNow } from '../../time/clock.js';
import { ServerUnavailable } from '../../transport/client.js';
import {
  planMove,
  type Anchors,
  type DropAt,
  type MoveBox,
  type MovePlan,
  type PlacePlan,
  type PlanCard,
  type TopPlan,
} from './drag-plan.js';
import { movedSentence, startedSentence, type MoveNames } from './move-words.js';
import { useKeepFocus, type KeptFocus } from './use-keep-focus.js';
import { placedCards } from './placed-cards.js';

export const CROSS_PROJECT_FEATURE = 'cross-project-order';
export const UNDO_TOAST_MS = 9000;
export const PROMPT_FAILED = 'The prompt could not be opened.';

export interface MoveSource extends BoardSource {
  readonly serverName: string;
  readonly projectNames: ReadonlyMap<string, string> | null;
}

export interface MoveContext {
  readonly sourceOf: (card: BoardCard) => MoveSource | undefined;
  readonly servers: readonly string[];
  readonly report: (sentence: string, uid: string) => void;
  readonly clear: () => void;
}

export interface PendingStart {
  readonly card: BoardCard;
  readonly source: MoveSource;
  readonly plan: PlacePlan;
  readonly boxes: BoxGroups;
  readonly prompt: OpenedPrompt;
}

export interface Mover {
  plan(card: BoardCard, box: MoveBox, index: DropAt, boxes: BoxGroups): MovePlan;
  namesFor(card: BoardCard): MoveNames;
  move(card: BoardCard, plan: MovePlan, boxes: BoxGroups): Promise<void>;
  readonly pending: PendingStart | null;
  start(text: string, anyway?: boolean): Promise<void>;
  cancelStart(): void;
  readonly said: string;
  say(text: string): void;
  readonly focus: KeptFocus;
}

const planCardOf = (card: BoardCard): PlanCard => ({
  id: card.task.id,
  ...(card.serverId === undefined ? {} : { serverId: card.serverId }),
  projectId: card.task.projectId,
  priority: card.task.priority,
  next: card.task.next,
  notBefore: card.task.notBefore,
});

const queuedAmongBlocked = (
  card: BoardCard,
  boxes: BoxGroups,
): { readonly card: BoardCard; readonly boxes: BoxGroups } =>
  boxOf(card) === 'blocked'
    ? { card: { ...card, blockers: [] }, boxes: { ...boxes, todo: boxes.blocked } }
    : { card, boxes };

export function originAnchors(plan: Mover['plan'], card: BoardCard, boxes: BoxGroups): Anchors {
  const queued = queuedAmongBlocked(card, boxes);
  const from = boxOf(queued.card);
  const box = queued.boxes[from];
  const own = box.filter((other) => other.serverId === card.serverId);
  const at = own.findIndex((other) => cardUid(other) === cardUid(card));
  const start = box.findIndex((other) => other.serverId === card.serverId);
  const origin = plan(queued.card, from, start + at, queued.boxes);
  return origin.kind === 'place' ? origin.anchors : {};
}

const queuedFrom = (box: MoveBox): boolean => box === 'todo' || box === 'blocked';

const landingOf = (card: BoardCard, planned: PlacePlan | TopPlan): MoveBox =>
  planned.box === 'todo' ? todoLandingOf(card) : planned.box;

const ENDS_WATCHES: readonly MoveBox[] = ['backlog', 'done', 'closed'];

// What the server does on a move and a move back does not restore: it drops the pause, the start time and
// the woken mark on leaving Todo and the open question on leaving Needs me, drops the watches on reaching
// Backlog or Done or on closing, and creates the next occurrence once a repeating task leaves Todo.
const cannotUndo = (card: BoardCard, box: MoveBox, now: number): boolean => {
  const from = boxOf(card);
  if (card.watches > 0 && ENDS_WATCHES.includes(box)) return true;
  if (queuedFrom(from) && box !== 'todo' && card.task.scheduleId !== null) return true;
  if (box === from || box === 'closed') return false;
  if (from === 'needs-me') return card.task.openQuestion;
  return (
    queuedFrom(from) &&
    (card.task.paused ||
      card.task.woken ||
      (card.task.notBefore !== null && Date.parse(card.task.notBefore) > now))
  );
};

export function useMove(context: MoveContext): Mover {
  const { sourceOf, servers, report, clear } = context;
  const now = useNow();
  const toasts = useToasts();
  const focus = useKeepFocus();
  const queryClient = useQueryClient();
  const { clientOf, connectionOf } = useServers();
  const write = useTaskWrite();
  const promptOf = usePromptOf();
  const markSeen = useMarkSeen();
  const [pending, setPending] = useState<PendingStart | null>(null);
  const [said, setSaid] = useState('');
  // A live region stays silent when its text is set to what it already holds.
  const say = useCallback(
    (text: string): void =>
      setSaid((last) => (text === last && text !== '' ? `${text}\u00a0` : text)),
    [],
  );

  const plan = useCallback(
    (card: BoardCard, box: MoveBox, index: DropAt, boxes: BoxGroups): MovePlan =>
      planMove({ ...planCardOf(card), box: boxOf(card) }, box, index, boxes[box].map(planCardOf), {
        now,
        servers,
        anyProject:
          card.serverId !== undefined &&
          featuresOf(connectionOf(card.serverId)).includes(CROSS_PROJECT_FEATURE),
      }),
    [now, servers, connectionOf],
  );

  const namesFor = useCallback(
    (card: BoardCard): MoveNames => {
      const source = sourceOf(card);
      return {
        project: source?.projectNames?.get(card.task.projectId) ?? null,
        server: servers.length > 1 ? (source?.serverName ?? null) : null,
      };
    },
    [sourceOf, servers],
  );

  const offerUndo = useCallback(
    async (
      source: MoveSource,
      id: string,
      sentence: string,
      expected: { readonly box: MoveBox; readonly priority: BoardCard['task']['priority'] },
      undo: (() => Promise<void>) | null,
    ): Promise<void> => {
      const key = tasksKey(source.serverId, source.keys.keyId);
      await queryClient.invalidateQueries({ queryKey: key }, { cancelRefetch: false });
      let toastId: number | null = null;
      const action =
        undo === null
          ? {}
          : {
              action: {
                label: 'Undo',
                run: () => {
                  if (toastId !== null) toasts.dismiss(toastId);
                  void undo();
                },
              },
            };
      toastId = toasts.confirm(sentence, {
        durationMs: UNDO_TOAST_MS,
        ...action,
      });
      if (undo === null) return;
      const elsewhere = (): boolean => {
        const found = queryClient
          .getQueryData<BoardCard[]>(key)
          ?.find((card) => card.task.id === id && !card.task.closed);
        if (expected.box === 'closed') return found !== undefined;
        return (
          found === undefined ||
          boxOf(found) !== expected.box ||
          found.task.priority !== expected.priority
        );
      };
      const stops: (() => void)[] = [];
      const check = (): void => {
        const gone = !toasts.snapshot().some((toast) => toast.id === toastId);
        if (!gone && !elsewhere()) return;
        for (const stop of stops.splice(0)) stop();
        if (!gone && toastId !== null) toasts.dismiss(toastId);
      };
      stops.push(queryClient.getQueryCache().subscribe(check), toasts.subscribe(check));
      check();
    },
    [queryClient, toasts],
  );

  const callFor = (source: MoveSource) => {
    const client = clientOf(source.serverId);
    if (client === null) throw new ServerUnavailable();
    return client;
  };

  const sentenceOf = (title: string, cause: unknown, lead = `Couldn't move ${title}.`): string =>
    failureSentence(lead, cause, WHEN_RUNNING);

  const sendMove = (
    source: MoveSource,
    card: BoardCard,
    status: BoardCard['task']['status'],
    anchors: Anchors,
    change: (cards: BoardCard[]) => BoardCard[],
    startInput?: string,
  ) =>
    write(
      source,
      () =>
        callRoute(callFor(source), moveClientTaskRoute, {
          id: card.task.id,
          status,
          ...anchors,
          ...(startInput === undefined ? {} : { startInput }),
        }),
      change,
    );

  const setClosed = (
    source: MoveSource,
    card: BoardCard,
    closed: boolean,
    anchors: Anchors = {},
  ): ReturnType<typeof write> =>
    write(
      source,
      () => callRoute(callFor(source), setClosedClientTaskRoute, { id: card.task.id, closed }),
      (cards) => {
        const others = cards.filter((other) => other.task.id !== card.task.id);
        return closed
          ? others
          : placedCards(others, card, { status: card.task.status, ...anchors });
      },
    );

  const undoMove = async (
    source: MoveSource,
    card: BoardCard,
    moved: PlacePlan | TopPlan,
    anchors: Anchors,
  ): Promise<void> => {
    clear();
    focus.keep({ uid: cardUid(card), control: 'grip' });
    const failed = async (): Promise<{ cause: unknown } | null> => {
      if (moved.box === 'closed') return setClosed(source, card, false, anchors);
      if (moved.kind === 'place' && moved.priority !== card.task.priority) {
        const refused = await write(
          source,
          () =>
            callRoute(callFor(source), configureClientTaskRoute, {
              id: card.task.id,
              priority: card.task.priority,
            }),
          (cards) =>
            cards.map((other) =>
              other.task.id === card.task.id
                ? { ...other, task: { ...other.task, priority: card.task.priority } }
                : other,
            ),
        );
        if (refused !== null) return refused;
      }
      return sendMove(source, card, card.task.status, anchors, (cards) =>
        placedCards(cards, card, { status: card.task.status, ...anchors }),
      );
    };
    const failure = await failed();
    // Only now, so that the column is not taken for the card before the card is back in it.
    focus.settle(cardUid(card), boxOf(card));
    if (failure !== null) {
      report(
        sentenceOf(card.title, failure.cause, `Couldn't undo the move of ${card.title}.`),
        cardUid(card),
      );
      return;
    }
    toasts.confirm(`${card.title} is back in ${boxLabel(boxOf(card))}.`);
  };

  const move = async (card: BoardCard, planned: MovePlan, boxes: BoxGroups): Promise<void> => {
    if (planned.kind === 'refuse' || !planned.writes) return;
    say('');
    const source = sourceOf(card);
    if (source === undefined) {
      report(sentenceOf(card.title, new ServerUnavailable()), cardUid(card));
      return;
    }
    const from = boxOf(card);
    if (from === 'proposals' && planned.kind === 'place' && planned.box === 'todo') {
      clear();
      const prompt = await promptOf(source, card).catch(() => null);
      if (prompt === null) {
        report(PROMPT_FAILED, cardUid(card));
        return;
      }
      markSeen(source, [card.task.id]).catch(() => undefined);
      setPending({ card, source, plan: planned, boxes, prompt });
      return;
    }
    clear();
    const names = namesFor(card);
    const before = { box: from, priority: card.task.priority };
    const landing = landingOf(card, planned);
    const sentence = movedSentence(card.title, planned, before, names, landing);
    const priority = planned.kind === 'place' ? planned.priority : card.task.priority;
    const origin = originAnchors(plan, card, boxes);
    const status =
      planned.kind === 'place'
        ? planned.status
        : planned.box === 'closed'
          ? card.task.status
          : planned.box;
    const failed =
      planned.box === 'closed'
        ? await setClosed(source, card, true)
        : await sendMove(
            source,
            card,
            status,
            planned.kind === 'place' ? planned.anchors : {},
            (cards) =>
              placedCards(cards, card, {
                status,
                priority,
                before: boxes[planned.box].filter((other) => cardUid(other) !== cardUid(card))[
                  planned.index
                ],
              }),
          );
    if (failed !== null) {
      report(sentenceOf(card.title, failed.cause), cardUid(card));
      return;
    }
    focus.settle(cardUid(card), from);
    await offerUndo(
      source,
      card.task.id,
      sentence,
      { box: landing, priority },
      cannotUndo(card, planned.box, now) ? null : () => undoMove(source, card, planned, origin),
    );
  };

  const start = async (text: string, anyway = false): Promise<void> => {
    if (pending === null) return;
    const { card, source, plan: planned, boxes, prompt } = pending;
    setPending(null);
    let lead = `Couldn't start ${card.title}.`;
    const change = (cards: BoardCard[]): BoardCard[] =>
      placedCards(cards, card, {
        status: 'todo',
        priority: planned.priority,
        before: boxes.todo[planned.index],
      });
    let failed: { cause: unknown } | null;
    try {
      const startInput = await sealPromptAsUser(source.keys, card.task.id, prompt.shape, text);
      if (anyway) {
        failed = await write(
          source,
          () =>
            callRoute(callFor(source), startAnywayClientTaskRoute, {
              id: card.task.id,
              startInput,
            }),
          change,
        );
        if (failed === null) {
          lead = `Couldn't move ${card.title}.`;
          failed = await sendMove(source, card, 'todo', planned.anchors, change);
        }
      } else {
        failed = await sendMove(source, card, 'todo', planned.anchors, change, startInput);
      }
    } catch (cause) {
      failed = { cause };
    }
    if (failed !== null) {
      report(sentenceOf(card.title, failed.cause, lead), cardUid(card));
      return;
    }
    const landing = anyway ? 'todo' : todoLandingOf(card);
    await offerUndo(
      source,
      card.task.id,
      startedSentence(card.title, landing),
      { box: landing, priority: planned.priority },
      null,
    );
  };

  return {
    plan,
    namesFor,
    move,
    pending,
    start,
    cancelStart: () => setPending(null),
    said,
    say,
    focus,
  };
}
