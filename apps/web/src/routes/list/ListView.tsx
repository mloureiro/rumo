import { DndContext, DragOverlay } from '@dnd-kit/core';
import { Button, VisuallyHidden } from '@mantine/core';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import {
  ArrowCounterClockwise,
  CheckCircle,
  Checks,
  Circle,
  Play,
  X,
} from '../../components/icons.js';
import { failureSentence, LoadFailed, TakeBack, usePhone } from '../../components/index.js';
import { offlineMachine } from '../../components/machines/index.js';
import { featuresOf, useServers } from '../../servers/index.js';
import {
  UNREADABLE_TITLE,
  cardUid,
  sealPromptAsUser,
  type BoardCard,
  type OpenedPrompt,
} from '../../tasks/card-model.js';
import { newestFirst } from '../../tasks/closed-cards.js';
import { useNow } from '../../time/clock.js';
import { ServerUnavailable } from '../../transport/client.js';
import { canTakeBack } from '../task/action-model.js';
import { usePromptOf } from '../board/board-data.js';
import type { SourceData } from '../board/BoardSources.js';
import { BoardAlert, REFRESH_WARNING } from '../board/Board.js';
import { EmptyColumnBox } from '../board/EmptyColumnBox.js';
import { useMoveMerged } from '../board/move-merged.js';
import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import {
  DISCARD_LEAD,
  MOVE_LEAD,
  REOPEN_LEAD,
  START_LEAD,
  TAKE_BACK_LEAD,
  useListActions,
} from './list-actions.js';
import { LIST_KEYS, shownKeys, type ListKey } from './list-filter.js';
import { groupOf, groupsOf } from './list-groups.js';
import { neighboursOf, useListReorder, type Anchors, type ReorderRow } from './list-reorder.js';
import { GROUP_WORDS } from './list-words.js';
import '../board/board.css';
import './list.css';
import { ListBlank } from './ListBlank.js';
import { ListChips } from './ListChips.js';
import { ListGroup } from './ListGroup.js';
import { ListNotice } from './ListNotice.js';
import {
  ListHandle,
  ListRowFace,
  ReorderableRow,
  type ListRowProps,
  type ProposalOrigin,
} from './ListRow.js';
import { ListSignals, RunningNow, type OfflineSignal } from './ListSignals.js';
import { NextWakeUp } from './NextWakeUp.js';
import { isUnseen, useMarkSeen } from './proposal-seen.js';
import { NOTICE_KEY, useListWrites, type Leaving } from './use-list-writes.js';

const SEEN_KEY = 'seen';
const MERGED_KEY = 'merged';
const MARK_SEEN_FAILED = "Couldn't mark the proposals as seen.";
const PROMPT_UNREADABLE = 'The prompt cannot be read here.';
const ICON = 'var(--rumo-icon-md)';

interface Pending {
  readonly card: BoardCard;
  readonly source: SourceData;
  readonly prompt: OpenedPrompt;
}

const bandOf = (card: BoardCard, now: number): string => {
  if (card.task.status !== 'todo') return '';
  const due = card.task.notBefore;
  if (due !== null && Date.parse(due) > now) return cardUid(card);
  return card.task.next === 'resume' ? 'resume' : 'fresh';
};

const reorderRowOf = (card: BoardCard, now: number): ReorderRow => ({
  uid: cardUid(card),
  id: card.task.id,
  serverId: card.serverId,
  priority: card.task.priority,
  title: card.title,
  band: bandOf(card, now),
});

export function ListView(props: {
  readonly sources: readonly SourceData[];
  readonly several: boolean;
  readonly filter: readonly ListKey[];
  readonly onToggle: (key: ListKey) => void;
  readonly onClear: () => void;
}): ReactNode {
  const { sources, several, filter } = props;
  const now = useNow();
  const phone = usePhone();
  const { active, connectionOf, select } = useServers();
  const promptOf = usePromptOf();
  const markSeen = useMarkSeen();
  const actions = useListActions();
  const [pending, setPending] = useState<Pending | null>(null);

  const open = useMemo(() => sources.flatMap((source) => source.cards ?? []), [sources]);
  const closed = useMemo(() => {
    const cards = sources.flatMap((source) => source.closed.cards ?? []);
    return several ? [...cards].sort(newestFirst) : cards;
  }, [sources, several]);
  const loading = sources.every((source) => source.cards === undefined);
  const closedFailed = sources.filter((source) => source.closed.failed);
  const closedKnown = sources.some((source) => source.closed.cards !== undefined);
  const all = useMemo(() => groupsOf(open, closed, LIST_KEYS), [open, closed]);
  const cardsOf = (key: ListKey): readonly BoardCard[] =>
    all.find((group) => group.key === key)?.cards ?? [];
  const shown = shownKeys(filter);
  const loadingOf = (key: ListKey): boolean =>
    key === 'closed' ? !closedKnown && closedFailed.length === 0 : loading;

  const counts: Partial<Record<ListKey, number>> = {};
  for (const key of LIST_KEYS) {
    if (key === 'closed' ? closedKnown : !loading) counts[key] = cardsOf(key).length;
  }

  const { working, failureOf, report, clear, notice, run, leave, announce, undo } =
    useListWrites(all);

  const sourceOf = useCallback(
    (card: BoardCard): SourceData | undefined =>
      sources.find((source) => source.serverId === card.serverId) ?? sources[0],
    [sources],
  );
  const projectFilter =
    sources.find((source) => source.projectFilter !== null)?.projectFilter ?? null;

  const unseenOf = (card: BoardCard): boolean =>
    card.serverId !== undefined &&
    !card.task.closed &&
    isUnseen(card.task, featuresOf(connectionOf(card.serverId)));
  const unseen = cardsOf('proposals').filter(unseenOf);

  const openOnServer = (card: BoardCard): void => {
    if (card.serverId !== undefined && card.serverId !== active?.id) select(card.serverId);
  };

  const originOf = (card: BoardCard): ProposalOrigin | null => {
    const parent = [...open, ...closed].find(
      (candidate) =>
        candidate.serverId === card.serverId && candidate.task.id === card.task.parentId,
    );
    return parent === undefined ? null : { id: parent.task.id, title: parent.title };
  };

  const offlineOf = (card: BoardCard) => {
    const source = sourceOf(card);
    return source === undefined
      ? null
      : offlineMachine(card.task, source.machines, source.onlineWithinSeconds, now);
  };

  const usageHoldOf = (card: BoardCard): number | null => {
    for (const machine of sourceOf(card)?.machines ?? []) {
      const until = machine.heldUntil.get(card.task.id);
      if (until !== undefined) return until;
    }
    return null;
  };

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

  const merged = useMoveMerged(
    cardsOf('needs-me'),
    sourceOf,
    (sentence) => report(sentence, MERGED_KEY),
    clear,
  );

  const markAllSeen = (): void => {
    document.querySelector<HTMLElement>("[data-heading='proposals']")?.focus();
    clear();
    const marking = sources.map((source) =>
      markSeen(
        source,
        unseen
          .filter((card) => sourceOf(card)?.serverId === source.serverId)
          .map((card) => card.task.id),
      ),
    );
    Promise.all(marking).catch(() => report(MARK_SEEN_FAILED, SEEN_KEY));
  };

  const leaveMerged = useCallback(
    (node: HTMLButtonElement | null) => () => {
      if (node !== null && node === document.activeElement) {
        queueMicrotask(() =>
          document.querySelector<HTMLElement>("[data-heading='needs-me']")?.focus(),
        );
      }
    },
    [],
  );

  const useGroupReorder = (key: 'proposals' | 'backlog' | 'todo') => {
    const cards = cardsOf(key);
    const rows = cards.map((card) => reorderRowOf(card, now));
    return useListReorder(rows, (row, anchors) => {
      const card = cards.find((candidate) => cardUid(candidate) === row.uid);
      if (card === undefined) return;
      write(card, MOVE_LEAD, (source) =>
        actions.move(source, {
          id: card.task.id,
          status: key === 'todo' ? 'todo' : 'backlog',
          ...anchors,
        }),
      );
    });
  };
  const reorders = {
    proposals: useGroupReorder('proposals'),
    backlog: useGroupReorder('backlog'),
    todo: useGroupReorder('todo'),
  };

  const actionsOf = (card: BoardCard, group: ListKey): ReactNode => {
    const busy = working.has(cardUid(card));
    if (group === 'proposals') {
      return (
        <>
          <Button
            variant="subtle"
            color="var(--rumo-danger)"
            leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
            data-action="discard"
            disabled={busy}
            onClick={() => discard(card)}
          >
            Discard
          </Button>
          <Button
            variant="default"
            leftSection={<Play size={ICON} weight="bold" aria-hidden="true" />}
            data-action="start"
            aria-disabled={busy || undefined}
            {...(busy ? { 'data-disabled': true } : {})}
            onClick={() => {
              if (!busy) openStart(card);
            }}
          >
            Start
          </Button>
        </>
      );
    }
    if (group === 'backlog') {
      const unreadable = card.title === UNREADABLE_TITLE;
      return (
        <>
          {unreadable ? <span className="rumo-list-why">{PROMPT_UNREADABLE}</span> : null}
          <Button
            variant="default"
            leftSection={<Circle size={ICON} weight="bold" aria-hidden="true" />}
            data-action="move"
            disabled={busy || unreadable}
            onClick={() => moveToTodo(card)}
          >
            Move to Todo
          </Button>
        </>
      );
    }
    if (group === 'running' && canTakeBack(card.task, now)) {
      return (
        <TakeBack machine={card.task.machine} disabled={busy} onConfirm={() => takeBack(card)} />
      );
    }
    if (group === 'closed') {
      return (
        <Button
          variant="default"
          leftSection={<ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />}
          data-action="reopen"
          disabled={busy}
          onClick={() => reopen(card)}
        >
          Reopen
        </Button>
      );
    }
    return null;
  };

  const rowProps = (card: BoardCard, group: ListKey): ListRowProps => {
    const source = sourceOf(card);
    const names = source?.projectNames ?? null;
    return {
      card,
      group,
      now,
      phone,
      unseen: unseenOf(card),
      serverName: several ? (source?.serverName ?? null) : null,
      projectName:
        projectFilter === null && names !== null && names.size > 1
          ? (names.get(card.task.projectId) ?? null)
          : null,
      origin: group === 'proposals' ? originOf(card) : null,
      usageHoldUntil: usageHoldOf(card),
      offline: offlineOf(card),
      error: failureOf(cardUid(card)),
      actions: actionsOf(card, group),
    };
  };

  const rowsFor = (key: ListKey): ReactNode[] => {
    const reorder =
      key === 'proposals' || key === 'backlog' || key === 'todo' ? reorders[key] : null;
    const items: ReactNode[] = cardsOf(key).map((card) => {
      const uid = cardUid(card);
      return reorder === null ? (
        <ListRowFace key={uid} {...rowProps(card, key)} handle={<ListHandle />} />
      ) : (
        <ReorderableRow
          key={uid}
          {...rowProps(card, key)}
          landing={reorder.landingOf(uid)}
          picked={reorder.pickedUid === uid}
          onKeyDown={reorder.onKeyDown(uid)}
          onBlur={reorder.onBlur(uid)}
        />
      );
    });
    if (notice === null || notice.group !== key) return items;
    const line = (
      <ListNotice
        key="notice"
        title={notice.card.title}
        text={notice.text}
        error={failureOf(NOTICE_KEY)}
        busy={notice.busy}
        {...(notice.undo === null ? {} : { onUndo: () => void undo() })}
        {...(notice.href === null ? {} : { href: notice.href })}
        onOpen={() => openOnServer(notice.card)}
      />
    );
    const at = Math.min(Math.max(notice.index, 0), items.length);
    return [...items.slice(0, at), line, ...items.slice(at)];
  };

  const onlyNeedsMe = filter.length === 1 && filter[0] === 'needs-me';
  const nothingNeeded = onlyNeedsMe && !loading && cardsOf('needs-me').length === 0;

  const emptyOf = (key: ListKey): ReactNode => {
    if (key === 'backlog' || key === 'todo') return <EmptyColumnBox status={key} over={false} />;
    if (key === 'closed' && closedFailed.some((source) => source.closed.cards === undefined))
      return null;
    return <div className="rumo-empty-box">{GROUP_WORDS[key].empty}</div>;
  };

  const closedNotices = closedFailed.map((source) => (
    <LoadFailed key={source.serverId} onRetry={source.closed.retry}>
      {several
        ? `The closed tasks of ${source.serverName} could not be loaded.`
        : 'The closed tasks could not be loaded.'}
    </LoadFailed>
  ));

  const headActionOf = (key: ListKey): ReactNode => {
    if (key === 'proposals' && unseen.length > 0) {
      return (
        <Button
          variant="subtle"
          leftSection={<Checks size={ICON} weight="bold" aria-hidden="true" />}
          onClick={markAllSeen}
        >
          Mark all seen
        </Button>
      );
    }
    const moving = merged.moving !== undefined;
    if (key === 'needs-me' && (merged.count > 0 || moving)) {
      return (
        <Button
          ref={leaveMerged}
          variant="subtle"
          leftSection={<CheckCircle size={ICON} weight="bold" aria-hidden="true" />}
          aria-disabled={moving || undefined}
          {...(moving ? { 'data-disabled': true } : {})}
          onClick={() => {
            if (!moving) void merged.run();
          }}
        >
          Move merged to Done ({merged.moving ?? merged.count})
        </Button>
      );
    }
    return undefined;
  };

  const groupView = (key: ListKey): ReactNode => {
    if (key === 'needs-me' && nothingNeeded && merged.moving === undefined) {
      return (
        <div key={key} className="rumo-list-blank">
          <h2 tabIndex={-1} data-heading={key}>
            Nothing needs you.
          </h2>
          <p>A task lands here when its agent finishes or asks a question.</p>
        </div>
      );
    }
    const action = headActionOf(key);
    const view = (
      <ListGroup
        key={key}
        group={key}
        count={loadingOf(key) ? null : cardsOf(key).length}
        phone={phone}
        unseen={key === 'proposals' ? unseen.length : 0}
        {...(action === undefined ? {} : { action })}
        failure={failureOf(key === 'proposals' ? SEEN_KEY : key === 'needs-me' ? MERGED_KEY : '')}
        notice={key === 'closed' ? closedNotices : null}
        empty={emptyOf(key)}
      >
        {rowsFor(key)}
      </ListGroup>
    );
    if (key !== 'proposals' && key !== 'backlog' && key !== 'todo') return view;
    const reorder = reorders[key];
    const lifted = cardsOf(key).find((card) => cardUid(card) === reorder.draggingUid);
    return (
      <DndContext key={key} {...reorder.dndProps}>
        {view}
        {createPortal(
          <DragOverlay dropAnimation={null}>
            {lifted === undefined ? null : (
              <ul className="rumo-list-rows rumo-list-lifted">
                <ListRowFace
                  {...rowProps(lifted, key)}
                  error={null}
                  handle={<ListHandle lifted />}
                  lifted
                />
              </ul>
            )}
          </DragOverlay>,
          document.body,
        )}
        <VisuallyHidden role="status" aria-live="polite">
          {reorder.said}
        </VisuallyHidden>
      </DndContext>
    );
  };

  const offline: OfflineSignal[] = cardsOf('todo').flatMap((card) => {
    const machine = offlineOf(card);
    return machine === null ? [] : [{ card, offline: machine }];
  });
  const silent = cardsOf('running').filter((card) => canTakeBack(card.task, now));

  const parkedEmpty =
    filter.length === 2 &&
    filter[0] === 'proposals' &&
    filter[1] === 'backlog' &&
    !loading &&
    notice === null &&
    cardsOf('proposals').length === 0 &&
    cardsOf('backlog').length === 0;

  return (
    <>
      <ListChips
        filter={filter}
        counts={counts}
        onToggle={props.onToggle}
        onClear={props.onClear}
      />
      {sources.some((source) => source.refreshFailed) ? (
        <BoardAlert tone="warn">{REFRESH_WARNING}</BoardAlert>
      ) : null}
      {onlyNeedsMe && !loading ? (
        <ListSignals
          now={now}
          unseen={unseen.length}
          offline={offline}
          silent={silent}
          busy={working}
          failureOf={failureOf}
          onTakeBack={takeBack}
          onOpen={openOnServer}
        />
      ) : null}
      {parkedEmpty ? <ListBlank scope={projectFilter?.name ?? null} /> : shown.map(groupView)}
      {nothingNeeded ? (
        <>
          <RunningNow
            now={now}
            running={cardsOf('running')}
            idle={cardsOf('running').length === 0}
            onOpen={openOnServer}
          />
          {!several && sources[0] !== undefined ? <NextWakeUp now={now} /> : null}
        </>
      ) : null}
      <ProposalStartDialog
        proposal={
          pending === null
            ? null
            : {
                id: pending.card.task.id,
                title: pending.card.title,
                text: pending.prompt.text,
                blockers: pending.card.blockers,
              }
        }
        onClose={() => setPending(null)}
        onStart={(text) => start(text)}
        onStartAnyway={(text) => start(text, true)}
        onOpenTask={() => {
          if (pending !== null) openOnServer(pending.card);
        }}
      />
    </>
  );
}
