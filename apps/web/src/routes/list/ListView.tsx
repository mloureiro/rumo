import { Button } from '@mantine/core';
import { Fragment, useCallback, useMemo, type ReactNode } from 'react';

import { CheckCircle } from '../../components/icons.js';
import { LoadFailed, LoadingWords, usePhone } from '../../components/index.js';
import { LastRead } from '../../components/LastRead.js';
import { offlineMachine, usageHoldUntil } from '../../components/machines/index.js';
import { useEpicFilter } from '../../epics/epic-filter.js';
import { useProjectFilter } from '../../projects/project-filter.js';
import { featuresOf, useServers } from '../../servers/index.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { newestFirst } from '../../tasks/closed-cards.js';
import { useNow } from '../../time/clock.js';
import { canTakeBack } from '../task/action-model.js';
import type { SourceData } from '../board/BoardSources.js';
import { TaskWarnings } from '../board/Board.js';
import { EmptyColumnBox } from '../board/EmptyColumnBox.js';
import { useMoveMerged } from '../board/move-merged.js';
import { MoveMergedButton } from '../board/MoveMergedButton.js';
import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import { LIST_KEYS, shownKeys, type ListKey } from './list-filter.js';
import { groupsOf, keptInNeedsMe } from './list-groups.js';
import { GROUP_WORDS } from './list-words.js';
import '../board/board.css';
import './list.css';
import { ListAnswer } from './ListAnswer.js';
import { ListBlank } from './ListBlank.js';
import { ListChips } from './ListChips.js';
import { ListGroup } from './ListGroup.js';
import { ListNotice } from './ListNotice.js';
import { ANSWERED, movedNotice } from './moved-notice.js';
import {
  ListHandle,
  ListRowFace,
  ReorderableRow,
  type ListRowProps,
  type ProposalOrigin,
} from './ListRow.js';
import { ListRowActions } from './ListRowActions.js';
import { useAnswerNotice } from './use-answer-notice.js';
import { useOpenRow } from './use-open-row.js';
import { ListSignals, RunningNow, type OfflineSignal } from './ListSignals.js';
import { NextWakeUp } from './NextWakeUp.js';
import { isUnseen, useMarkSeen } from './proposal-seen.js';
import { useOpenOnServer } from './row-open.js';
import {
  DragLabel,
  DropPlace,
  labelOf,
  useHeldSpace,
  useLifting,
  useMove,
} from '../moving/index.js';
import { StaticLabel } from '../moving/DropPlace.js';
import { MoveProvider } from '../moving/MoveProvider.js';
import { useMoveControls } from '../moving/use-move-controls.js';
import { originAnchors } from '../moving/use-move.js';
import { BOX_LOOKS, boxOf, groupByBox, type BoardBox } from '../board/boxes.js';
import { BoardDnd } from '../board/drag.js';
import { useListCommands } from './use-list-commands.js';
import { NOTICE_KEY, rowWith, useListWrites } from './use-list-writes.js';

const SEEN_KEY = 'seen';
const MERGED_KEY = 'merged';
const MERGED_LOOK = { color: 'var(--rumo-text)' };
const LIST_BOXES = ['proposals', 'backlog', 'todo'] as const;
const onlyInside = (from: BoardBox): string =>
  `Here a row only changes place inside ${BOX_LOOKS[from].label}.`;
const MARK_SEEN_FAILED = "Couldn't mark the proposals as seen.";

// The one Try again of a List with nothing to show asks for its closed tasks too.
const withClosed = (source: SourceData): SourceData =>
  source.closed.failed
    ? { ...source, reload: () => Promise.all([source.reload(), source.closed.retry()]) }
    : source;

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
  const { connectionOf, servers: serverList } = useServers();
  const { projectId } = useProjectFilter();
  const { epicId } = useEpicFilter();
  const openOnServer = useOpenOnServer();
  const markSeen = useMarkSeen();

  const open = useMemo(() => sources.flatMap((source) => source.cards ?? []), [sources]);
  const closed = useMemo(() => {
    const cards = sources.flatMap((source) => source.closed.cards ?? []);
    return several ? [...cards].sort(newestFirst) : cards;
  }, [sources, several]);
  const unloaded = sources.length > 0 && sources.every((source) => source.neverLoaded);
  const loading = !unloaded && sources.every((source) => source.cards === undefined);
  const closedFailed = sources.filter((source) => source.closed.failed);
  const closedKnown = sources.some((source) => source.closed.cards !== undefined);
  const closedUnread = !closedKnown && closedFailed.length > 0;
  const all = useMemo(() => groupsOf(open, closed, LIST_KEYS), [open, closed]);
  const cardsOf = (key: ListKey): readonly BoardCard[] =>
    all.find((group) => group.key === key)?.cards ?? [];
  const shown = shownKeys(filter).filter(
    (key) =>
      (!unloaded || (key === 'closed' && closedKnown)) &&
      (key !== 'blocked' || filter.includes(key) || cardsOf(key).length > 0),
  );
  const loadingOf = (key: ListKey): boolean =>
    key === 'closed' ? !closedKnown && !closedUnread : loading;

  const {
    working,
    failureOf,
    report,
    clear,
    dropMessages,
    dismissNotice,
    notice,
    run,
    leave,
    announce,
    undo,
  } = useListWrites(all);
  const answered = notice?.action === ANSWERED ? notice : null;
  const moved = answered === null ? null : movedNotice(all, answered.uid);

  const openRow = useOpenRow({
    addedAmongRows: moved === null ? '' : (answered?.uid ?? ''),
    needsMe: cardsOf('needs-me'),
    cards: [...open, ...closed],
    reports: (card) =>
      sources.some((source) => source.serverId === card.serverId && source.cards !== undefined),
    shown: shown.includes('needs-me'),
    scope: `${projectId ?? ''} ${epicId ?? ''}`,
  });
  const { kept } = openRow;
  const keptCard = kept?.card;
  // A held row is still where its notice would stand, and says itself where the task went.
  const movedLine =
    keptCard !== undefined && answered !== null && cardUid(keptCard) === answered.uid
      ? null
      : moved;
  const keptIndex = kept?.index ?? 0;
  const drawn = useMemo(
    () => (keptCard === undefined ? all : keptInNeedsMe(all, keptCard, keptIndex)),
    [all, keptCard, keptIndex],
  );
  const drawnOf = (key: ListKey): readonly BoardCard[] =>
    drawn.find((group) => group.key === key)?.cards ?? [];

  const counts: Partial<Record<ListKey, number>> = {};
  for (const key of LIST_KEYS) {
    if (key === 'closed' ? closedKnown : !loading && !unloaded) counts[key] = cardsOf(key).length;
  }

  const sourceOf = useCallback(
    (card: BoardCard): SourceData | undefined =>
      sources.find((source) => source.serverId === card.serverId) ?? sources[0],
    [sources],
  );
  useAnswerNotice({
    answer: answered,
    shown: movedLine !== null,
    backInNeedsMe:
      answered !== null && cardsOf('needs-me').some((card) => cardUid(card) === answered.uid),
    readAt: answered === null ? undefined : sourceOf(answered.card)?.readAt,
    onEnd: dismissNotice,
  });
  const projectFilter =
    sources.find((source) => source.projectFilter !== null)?.projectFilter ?? null;

  const unseenOf = (card: BoardCard): boolean =>
    card.serverId !== undefined &&
    !card.task.closed &&
    isUnseen(card.task, featuresOf(connectionOf(card.serverId)));
  const unseen = cardsOf('proposals').filter(unseenOf);

  const originOf = (card: BoardCard): ProposalOrigin | null => {
    const parent = [...open, ...closed].find(
      (candidate) =>
        candidate.serverId === card.serverId && candidate.task.id === card.task.parentId,
    );
    return parent === undefined
      ? null
      : { id: parent.task.id, title: parent.title, icon: parent.icon };
  };

  const offlineOf = (card: BoardCard) => {
    const source = sourceOf(card);
    return source === undefined
      ? null
      : offlineMachine(card.task, source.machines, source.onlineWithinSeconds, now);
  };

  const usageHoldOf = (card: BoardCard): number | null => {
    const source = sourceOf(card);
    return source === undefined
      ? null
      : usageHoldUntil(card.task, source.machines, source.onlineWithinSeconds, now);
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

  const servers = useMemo(() => sources.map((source) => source.serverId), [sources]);
  const mover = useMove({ sourceOf, servers, report, clear: dropMessages });
  const boxes = useMemo(() => {
    const rowsOf = (key: ListKey): BoardCard[] => [
      ...(drawn.find((group) => group.key === key)?.cards ?? []),
    ];
    return {
      ...groupByBox([...open]),
      proposals: rowsOf('proposals'),
      backlog: rowsOf('backlog'),
      todo: rowsOf('todo'),
    };
  }, [open, drawn]);
  const lifting = useLifting({
    cards: open,
    boxes,
    mover,
    report,
    clear,
    outsideOwnBox: onlyInside,
    movable: LIST_BOXES,
  });
  const commands = useListCommands({
    anchorsOf: (card) => originAnchors(mover.plan, card, boxes),
    sourceOf,
    cardsOf: drawnOf,
    run,
    leave,
    announce,
  });
  const { pending, takeBack } = commands;
  const controls = useMoveControls({
    cards: open,
    boxes,
    mover,
    order: LIST_BOXES,
    report,
    clear,
    outsideOwnBox: onlyInside,
    movable: LIST_BOXES,
  });
  const keys = controls.keyboard;
  const planned = lifting.planned;
  const space = useHeldSpace(
    lifting.uid !== null,
    planned !== null && planned.kind !== 'refuse' ? planned : null,
  );
  const keyed = keys.planned !== null && keys.planned.kind !== 'refuse' ? keys.planned : null;
  const keyedPlace = keyed !== null && keyed.writes && shown.includes(keyed.box) ? keyed : null;
  const keyedLabel =
    keyed === null || keys.card === undefined
      ? null
      : labelOf(keyed, keys.card.task.priority, mover.namesFor(keys.card));

  const panelOf = (card: BoardCard): ReactNode => {
    const uid = cardUid(card);
    const serverId = sourceOf(card)?.serverId;
    const server = serverList.find((candidate) => candidate.id === serverId);
    if (server === undefined) return null;
    const index = drawnOf('needs-me').indexOf(card);
    return (
      <ListAnswer
        server={server}
        taskId={card.task.id}
        title={card.title}
        offline={offlineOf(card)}
        panelId={openRow.panelId}
        onOpenTask={() => openOnServer(card)}
        onClose={() => {
          rowWith(uid)?.querySelector<HTMLElement>("[data-action='answer']")?.focus();
          openRow.close();
        }}
        onSending={(under) => openRow.sent(uid, under)}
        onCommand={(moves, unsent) => {
          if (!unsent) openRow.commanded(uid, moves);
          if (!moves) return;
          announce(
            card,
            { uid, group: 'needs-me', index, action: ANSWERED },
            { text: '', href: `/tasks/${card.task.id}`, undo: null },
          );
        }}
        openedByPress={openRow.openedByPress}
        onEdit={openRow.edited}
        onPick={openRow.picked}
        held={
          openRow.kept === null || openRow.sending
            ? null
            : {
                group:
                  all.find((group) => group.cards.some((other) => cardUid(other) === uid))?.key ??
                  null,
              }
        }
      />
    );
  };

  const rowProps = (card: BoardCard, group: ListKey): ListRowProps => {
    const source = sourceOf(card);
    const names = source?.projectNames ?? null;
    const name = names?.get(card.task.projectId);
    return {
      card,
      group,
      now,
      phone,
      unseen: unseenOf(card),
      serverName: several ? (source?.serverName ?? null) : null,
      project:
        projectFilter === null && names !== null && names.size > 1 && name !== undefined
          ? { name, icon: source?.projectIcons?.get(card.task.projectId) ?? null }
          : null,
      origin: group === 'proposals' ? originOf(card) : null,
      usageHoldUntil: usageHoldOf(card),
      offline: offlineOf(card),
      error: failureOf(cardUid(card)),
      actions: (
        <ListRowActions
          card={card}
          group={group}
          now={now}
          busy={working.has(cardUid(card))}
          commands={commands}
          answer={{
            open: openRow.uid === cardUid(card),
            panelId: openRow.panelId,
            toggle: () => openRow.toggle(card, drawnOf(group).indexOf(card)),
          }}
        />
      ),
      ...(group === 'needs-me' && openRow.uid === cardUid(card) ? { panel: panelOf(card) } : {}),
    };
  };

  const rowsFor = (key: ListKey): ReactNode[] => {
    const movable = LIST_BOXES.some((box) => box === key);
    const items: ReactNode[] = drawnOf(key).map((card) => {
      const uid = cardUid(card);
      return movable ? (
        <ReorderableRow
          key={uid}
          {...rowProps(card, key)}
          picked={keys.uid === uid}
          {...(keys.uid === uid && keyedPlace === null && keyedLabel !== null
            ? { note: <StaticLabel label={keyedLabel} /> }
            : {})}
          away={space?.box === key && lifting.uid === uid}
        />
      ) : (
        <ListRowFace key={uid} {...rowProps(card, key)} handle={<ListHandle />} />
      );
    });
    const dropped =
      space?.box === key
        ? { ...space, height: lifting.height, uid: lifting.uid, label: null }
        : keyedPlace?.box === key
          ? {
              index: keyedPlace.index,
              height: keys.height,
              uid: keys.uid,
              label: keyedLabel,
              empty: false,
            }
          : null;
    if (dropped !== null) {
      const staying = drawnOf(key).filter((card) => cardUid(card) !== dropped.uid);
      const next = staying[dropped.index];
      const before = next === undefined ? items.length : drawnOf(key).indexOf(next);
      items.splice(
        before,
        0,
        <DropPlace
          key="drop-place"
          as="li"
          height={dropped.height}
          label={dropped.label}
          at={dropped.index}
          empty={dropped.empty}
        />,
      );
    }
    if (notice === null || notice.group !== key || (answered !== null && movedLine === null)) {
      return items;
    }
    const line = (
      <ListNotice
        key="notice"
        title={(moved?.card ?? notice.card).title}
        text={moved?.text ?? notice.text}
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
  const nothingNeeded = onlyNeedsMe && !loading && !unloaded && drawnOf('needs-me').length === 0;

  const emptyOf = (key: ListKey): ReactNode => {
    if (cardsOf(key).length > 0) return null;
    if (key === 'backlog' || key === 'todo') return <EmptyColumnBox box={key} />;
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
        <Button variant="subtle" color="var(--rumo-text)" onClick={markAllSeen}>
          Mark all seen
        </Button>
      );
    }
    const moving = merged.moving !== undefined;
    if (key === 'needs-me' && (merged.count > 0 || moving)) {
      return (
        <MoveMergedButton
          ref={leaveMerged}
          count={merged.moving ?? merged.count}
          moving={moving}
          silentServer={merged.silentServer}
          onMove={() => void merged.run()}
          look={MERGED_LOOK}
        />
      );
    }
    return undefined;
  };

  const groupView = (key: ListKey): ReactNode => {
    if (key === 'needs-me' && nothingNeeded && merged.moving === undefined) {
      return (
        <Fragment key={key}>
          {moved === null ? null : <ul className="rumo-list-rows">{rowsFor(key)}</ul>}
          <div className="rumo-list-blank">
            <CheckCircle
              size="var(--rumo-icon-lg)"
              weight="fill"
              color="var(--rumo-status-done)"
              aria-hidden="true"
            />
            <h2 tabIndex={-1} data-heading={key}>
              Nothing needs you.
            </h2>
            <p>A task lands here when its agent finishes or asks a question.</p>
          </div>
        </Fragment>
      );
    }
    const action = headActionOf(key);
    return (
      <Fragment key={key}>
        <ListGroup
          group={key}
          count={loadingOf(key) || (key === 'closed' && closedUnread) ? null : cardsOf(key).length}
          unloaded={key === 'closed' && closedUnread}
          phone={phone}
          unseen={key === 'proposals' ? unseen.length : 0}
          {...(action === undefined ? {} : { action })}
          failure={failureOf(key === 'proposals' ? SEEN_KEY : key === 'needs-me' ? MERGED_KEY : '')}
          notice={key === 'closed' ? closedNotices : null}
          empty={emptyOf(key)}
          dragging={lifting.uid !== null || keys.uid !== null}
        >
          {rowsFor(key)}
        </ListGroup>
      </Fragment>
    );
  };

  const offline: OfflineSignal[] = [
    ...cardsOf('todo'),
    ...cardsOf('blocked'),
    ...cardsOf('running'),
  ].flatMap((card) => {
    const machine = offlineOf(card);
    return machine === null ? [] : [{ card, offline: machine }];
  });
  const running = cardsOf('running').filter((card) => offlineOf(card) === null);
  const silent = running.filter((card) => canTakeBack(card.task, now));

  const parkedEmpty =
    filter.length === 2 &&
    filter[0] === 'proposals' &&
    filter[1] === 'backlog' &&
    !loading &&
    !unloaded &&
    notice === null &&
    cardsOf('proposals').length === 0 &&
    cardsOf('backlog').length === 0;

  return (
    <MoveProvider controls={controls} mover={mover}>
      {shown.some(loadingOf) ? <LoadingWords /> : null}
      {phone ? <LastRead placement="page" /> : null}
      <ListChips
        filter={filter}
        counts={counts}
        onToggle={props.onToggle}
        onClear={props.onClear}
      />
      <TaskWarnings sources={unloaded ? sources.map(withClosed) : sources} />
      {onlyNeedsMe && !loading && !unloaded ? (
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
      {parkedEmpty ? (
        <ListBlank scope={projectFilter?.name ?? null} />
      ) : (
        <BoardDnd
          onStart={(started) => {
            keys.cancel();
            lifting.onStart(started);
          }}
          onDrop={lifting.onDrop}
          onCancel={lifting.onCancel}
          overlay={
            lifting.card === undefined ? null : (
              <div className="rumo-lifted">
                <DragLabel
                  label={
                    planned === null
                      ? null
                      : labelOf(planned, lifting.card.task.priority, mover.namesFor(lifting.card))
                  }
                />
                <ul className="rumo-list-rows rumo-list-lifted">
                  <ListRowFace
                    {...rowProps(lifting.card, boxOf(lifting.card))}
                    error={null}
                    handle={<ListHandle lifted />}
                    lifted
                  />
                </ul>
              </div>
            )
          }
        >
          <div
            className="rumo-list-groups"
            onClickCapture={(event) => {
              if (!openRow.blocks(event)) return;
              event.stopPropagation();
              event.preventDefault();
            }}
          >
            {shown.map(groupView)}
          </div>
        </BoardDnd>
      )}
      {nothingNeeded ? (
        <>
          <RunningNow
            now={now}
            running={running}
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
        serverId={pending?.card.serverId}
        onClose={commands.cancelStart}
        onStart={(text) => commands.start(text)}
        onStartAnyway={(text) => commands.start(text, true)}
        onOpenTask={() => {
          if (pending !== null) openOnServer(pending.card);
        }}
      />
    </MoveProvider>
  );
}
