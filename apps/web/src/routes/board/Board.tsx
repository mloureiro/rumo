import { Box, Stack } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';

import { DismissButton, Notice, useFailure } from '../../components/index.js';
import { useLayoutTier } from '../../components/layout-tier.js';
import { offlineMachine, type OfflineMachine } from '../../components/machines/index.js';
import type { BoardData } from './board-data.js';
import type { SourceData } from './BoardSources.js';
import {
  BOARD_TRACKS,
  groupByBox,
  PHONE_SECTIONS,
  withoutIdleWaiting,
  type BoardBox,
} from './boxes.js';
import { useMoveMerged } from './move-merged.js';
import { BoardEmpty, BoardEpicEmpty, BoardFilteredEmpty } from './BoardEmpty.js';
import './board.css';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { useTaskList } from '../../tasks/task-list.js';
import {
  boardWaitsForSetup,
  hasTaskBeyondGuide,
  SetupPointer,
  useSetup,
  useSetupSkip,
} from '../../setup/index.js';
import { SetupGuide } from '../setup/index.js';
import { useNow } from '../../time/clock.js';
import { newestFirst } from '../../tasks/closed-cards.js';
import { canDropOn } from './columns.js';
import { DragLabel, labelOf, useLifting, useMove } from '../moving/index.js';
import { ProposalStartDialog } from './ProposalStartDialog.js';
import { useOpenOnServer } from '../list/row-open.js';
import {
  trackSize,
  useColumnStates,
  widthKeyOf,
  type ColumnState,
  type WidthKey,
} from './column-state.js';
import { ColumnActions } from './ColumnActions.js';
import { CardFace } from './CardFace.js';
import { useUnseenCard } from './CardView.js';
import { ColumnRail } from './ColumnRail.js';
import { ColumnView, type ColumnViewProps, type LoadFailure } from './ColumnView.js';
import { BoardDnd } from './drag.js';
import { SectionJumps } from './SectionJumps.js';
import { useSliceOpen } from './slice-open.js';

export const REFRESH_WARNING =
  'Could not refresh the board. Showing the last cards received; retrying.';

export function BoardAlert(props: {
  readonly tone: 'warn' | 'danger';
  readonly title?: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Notice tone={props.tone}>
      {props.title === undefined ? null : <div className="rumo-notice-title">{props.title}</div>}
      {props.children}
    </Notice>
  );
}

export function CliBanner(props: { readonly data: BoardData }): ReactNode {
  const names = props.data.machines.filter((machine) => machine.incompatible).map((m) => m.name);
  if (names.length === 0) return null;
  return (
    <BoardAlert tone="warn" title="CLI no longer accepted">
      The CLI on {names.join(', ')} is no longer accepted by this server. Update it on{' '}
      {names.length === 1 ? 'that machine' : 'those machines'} so it can take tasks again.
    </BoardAlert>
  );
}

const BAR_OPENS_AFTER_MS = 350;
const MERGED_KEY = 'merged';

export interface ExpandedSections {
  readonly done: boolean;
  readonly closed: boolean;
}

const dropStatusOf = (track: readonly BoardBox[]): TaskStatus | undefined =>
  track.filter(isStatus).find(canDropOn);

const isStatus = (box: BoardBox): box is TaskStatus => box !== 'proposals' && box !== 'closed';

function TrackRest(props: { readonly status: TaskStatus; readonly over: boolean }): ReactNode {
  return (
    <div
      className="rumo-track-rest"
      data-rest={props.status}
      data-drop={props.status}
      data-drop-end="true"
      data-over={props.over ? 'true' : undefined}
    />
  );
}

export function Board(props: {
  readonly sources: readonly SourceData[];
  readonly showServers?: boolean;
  readonly expanded: ExpandedSections;
  readonly onExpand: (section: keyof ExpandedSections, open: boolean) => void;
}): ReactNode {
  const { sources } = props;
  const now = useNow();
  const tier = useLayoutTier();
  const [dragging, setDragging] = useState(false);
  const { failure, report, clear } = useFailure<string>();
  const columns = useColumnStates();
  const slices = useSliceOpen(dragging);
  const tracksRef = useRef<HTMLDivElement>(null);
  const several = props.showServers === true || sources.length > 1;
  const cards = useMemo(() => sources.flatMap((source) => source.cards ?? []), [sources]);
  const closed = useMemo(() => {
    const listed = sources.flatMap((source) => source.closed.cards ?? []);
    return sources.length > 1 ? [...listed].sort(newestFirst) : listed;
  }, [sources]);
  const groups = useMemo(() => ({ ...groupByBox(cards), closed }), [cards, closed]);
  const sourceOf = useCallback(
    (card: BoardCard): BoardData | undefined =>
      sources.find((source) => source.serverId === card.serverId) ?? sources[0],
    [sources],
  );

  const projectNameFor = useCallback(
    (card: BoardCard): string | null => {
      const source = sourceOf(card);
      if (source !== undefined && source.projectFilter !== null) return null;
      const names = source?.projectNames ?? null;
      return names !== null && names.size > 1 ? (names.get(card.task.projectId) ?? null) : null;
    },
    [sourceOf],
  );
  const serverNameFor = useCallback(
    (card: BoardCard): string | null => (several ? (sourceOf(card)?.serverName ?? null) : null),
    [several, sourceOf],
  );

  const isUnseenCard = useUnseenCard();

  const usageHoldFor = useCallback(
    (card: BoardCard): number | null => {
      for (const machine of sourceOf(card)?.machines ?? []) {
        const until = machine.heldUntil.get(card.task.id);
        if (until !== undefined) return until;
      }
      return null;
    },
    [sourceOf],
  );

  const offlineFor = useCallback(
    (card: BoardCard): OfflineMachine | null => {
      const source = sourceOf(card);
      return source === undefined
        ? null
        : offlineMachine(card.task, source.machines, source.onlineWithinSeconds, now);
    },
    [sourceOf, now],
  );

  const reportMerged = useCallback(
    (sentence: string): void => report(sentence, MERGED_KEY),
    [report],
  );
  const merged = useMoveMerged(groups['needs-me'], sourceOf, reportMerged, clear);

  const servers = useMemo(() => sources.map((source) => source.serverId), [sources]);
  const mover = useMove({ sourceOf, servers, report, clear });
  const openOnServer = useOpenOnServer();
  const errorFor = useCallback(
    (card: BoardCard): string | null => (failure?.key === cardUid(card) ? failure.sentence : null),
    [failure],
  );

  const lifting = useLifting({ cards, boxes: groups, mover, report, clear });
  const { target, planned, card: liftedCard, refresh } = lifting;

  const [peeked, setPeeked] = useState<WidthKey | null>(null);
  const hoveredBar = target?.rail === true ? target.track : null;
  const hoveredTrack = target?.track ?? null;
  useEffect(() => {
    if (hoveredBar === null || hoveredBar === 'closed') return undefined;
    const timer = setTimeout(() => setPeeked(hoveredBar as WidthKey), BAR_OPENS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [hoveredBar]);
  useEffect(() => {
    if (peeked !== null && hoveredTrack !== peeked) setPeeked(null);
  }, [peeked, hoveredTrack]);
  useLayoutEffect(() => refresh(), [refresh, peeked]);

  const loading = sources.every((source) => source.cards === undefined);
  const settled = sources.every((source) => source.cards !== undefined);
  const unseen = groups.proposals.filter(isUnseenCard).length;
  const closedFailures: readonly LoadFailure[] = sources
    .filter((source) => source.closed.failed)
    .map((source) => ({
      key: source.serverId,
      message: several
        ? `The closed tasks of ${source.serverName} could not be loaded.`
        : 'The closed tasks could not be loaded.',
      retry: source.closed.retry,
    }));
  const closedLoading =
    closedFailures.length === 0 && sources.every((source) => source.closed.cards === undefined);
  const isShown = (box: BoardBox): boolean => {
    if (tier === 'phone') {
      return box === 'done' || box === 'closed' ? props.expanded[box] : true;
    }
    const key = widthKeyOf(box);
    return columns.states[key] !== 'rail' || peeked === key;
  };
  const placeShown = planned !== null && planned.kind !== 'refuse' && isShown(planned.box);
  const columnFor = (box: BoardBox, extra: Partial<ColumnViewProps> = {}): ReactNode => (
    <ColumnView
      key={box}
      box={box}
      cards={groups[box]}
      now={now}
      loading={box === 'closed' ? closedLoading : loading}
      projectNameFor={projectNameFor}
      serverNameFor={serverNameFor}
      usageHoldFor={usageHoldFor}
      offlineFor={offlineFor}
      errorFor={errorFor}
      lifted={placeShown ? lifting.uid : null}
      over={target?.box === box && planned !== null && planned.kind !== 'refuse'}
      refusal={target?.box === box && planned?.kind === 'refuse' ? planned.reason : null}
      place={
        placeShown && planned.box === box ? { index: planned.index, height: lifting.height } : null
      }
      {...(box === 'proposals' ? { unseen } : {})}
      {...(box === 'closed' ? { failures: closedFailures } : {})}
      {...(box === 'needs-me'
        ? {
            mergedCount: merged.count,
            onMoveMerged: () => void merged.run(),
            ...(merged.moving === undefined ? {} : { movingMerged: merged.moving }),
          }
        : {})}
      {...extra}
    />
  );

  const emptyBoard = settled && cards.length === 0;
  const filter = sources.find((source) => source.projectFilter !== null)?.projectFilter ?? null;
  const hiddenByFilter = sources.reduce(
    (sum, source) => sum + (source.projectFilter?.hidden ?? 0),
    0,
  );
  const epicFiltered = sources.some((source) => source.epicFilter);
  const { state: setup, unavailable: setupUnavailable } = useSetup();
  const { skipped, skip } = useSetupSkip();
  const refreshing = useTaskList().tasks.isFetching;
  const [guideShown, setGuideShown] = useState(false);
  const guideAllowed = setup !== null && !skipped && !several;
  const unfiltered = !epicFiltered && !(filter !== null && hiddenByFilter > 0);
  const [guideTaskId, setGuideTaskId] = useState<string | null>(null);
  if (guideAllowed && setup.guided && emptyBoard && unfiltered && !refreshing && !guideShown) {
    setGuideShown(true);
  } else if (
    guideShown &&
    hasTaskBeyondGuide(
      cards.map((card) => card.task.id),
      guideTaskId,
    )
  ) {
    setGuideShown(false);
    setGuideTaskId(null);
  }
  const guide = guideAllowed && guideShown ? setup : null;
  const waitingForSetup = boardWaitsForSetup({
    setupResolved: setup !== null,
    setupUnavailable,
    skipped,
    several,
  });
  const guideArriving =
    guideAllowed && setup.guided && emptyBoard && unfiltered && !guideShown && refreshing;
  const phone = tier === 'phone';
  const tracks = withoutIdleWaiting(BOARD_TRACKS, groups);
  const widthOf = (track: readonly BoardBox[]): ColumnState =>
    columns.states[widthKeyOf(track[0] as BoardBox)];

  const refocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    const selector = refocus.current;
    if (selector === null) return;
    refocus.current = null;
    const target = tracksRef.current?.querySelector<HTMLElement>(selector);
    target?.focus();
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [columns.states]);

  const jump = (box: BoardBox): void => {
    if (box === 'done') flushSync(() => props.onExpand('done', true));
    const section = document.querySelector<HTMLElement>(
      `.rumo-board-sections [data-column="${box}"]`,
    );
    section?.querySelector<HTMLElement>('.rumo-col-head')?.focus({ preventScroll: true });
    section?.scrollIntoView({ block: 'start' });
  };

  const phoneSection = (box: BoardBox): ReactNode => {
    if (box !== 'done' && box !== 'closed') return columnFor(box, { layout: 'section' });
    return columnFor(box, {
      layout: 'section',
      collapsed: !props.expanded[box],
      onToggle: () => props.onExpand(box, !props.expanded[box]),
    });
  };

  const trackView = (track: readonly BoardBox[]): ReactNode => {
    const first = track[0] as BoardBox;
    const key = widthKeyOf(first);
    const stored = widthOf(track);
    const width = stored === 'rail' && peeked === key ? 'peek' : stored;
    const dropStatus = dropStatusOf(track);
    const rest =
      dropStatus === undefined ? null : (
        <TrackRest
          status={dropStatus}
          over={target?.rest === true && target.track === key && planned?.kind !== 'refuse'}
        />
      );
    const change = (next: ColumnState): void => {
      if (next === 'rail') refocus.current = `[data-width-key="${key}"] .rumo-rail`;
      columns.set(key, next);
    };
    return (
      <div
        key={key}
        className="rumo-board-track"
        data-width={width}
        data-width-key={key}
        data-drop-default={dropStatus ?? first}
        data-grows={key === 'needsMe' || key === 'done' || key === 'closed' ? 'left' : 'right'}
        data-open={width === 'slice' && slices.isOpen(key) ? 'true' : undefined}
        onClickCapture={width === 'slice' ? (event) => slices.tap(key, event) : undefined}
      >
        {width === 'rail' ? (
          <ColumnRail
            sections={track.map((box) => ({
              box,
              count: box === 'closed' || loading ? null : groups[box].length,
              unseen: box === 'proposals' ? unseen : 0,
            }))}
            drop={dropStatus ?? first}
            over={hoveredBar === key && planned !== null && planned.kind !== 'refuse'}
            refusing={hoveredBar === key && planned?.kind === 'refuse'}
            onRestore={() => {
              refocus.current = `[data-width-key="${key}"] .rumo-col-head`;
              columns.restore(key);
            }}
          />
        ) : (
          <div className="rumo-track-body">
            {track.map((box) =>
              columnFor(box, {
                ...(box === first && width !== 'peek'
                  ? { actions: <ColumnActions column={key} state={width} onChange={change} /> }
                  : {}),
                ...(box === track.at(-1) && rest !== null ? { rest } : {}),
              }),
            )}
          </div>
        )}
        {width !== 'rail' ? null : rest}
      </div>
    );
  };

  const body = ((): ReactNode => {
    if (phone) {
      const sections = withoutIdleWaiting([PHONE_SECTIONS], groups)[0] ?? [];
      return (
        <>
          <SectionJumps
            sections={sections
              .filter((box) => box !== 'closed')
              .map((box) => ({ box, count: loading ? null : groups[box].length }))}
            onJump={jump}
          />
          <div className="rumo-board-sections">{sections.map(phoneSection)}</div>
        </>
      );
    }
    return (
      <Box
        ref={tracksRef}
        className="rumo-board-tracks"
        data-tier={tier}
        data-dragging={dragging ? 'true' : undefined}
        style={{ '--board-columns': tracks.map((track) => trackSize(widthOf(track))).join(' ') }}
        {...(tier === 'tablet' ? { tabIndex: 0, role: 'region', 'aria-label': 'Board' } : {})}
      >
        {tracks.map(trackView)}
      </Box>
    );
  })();

  return (
    <Stack gap="sm" className="rumo-board-stack">
      <div className="rumo-board-above">
        {failure?.key !== MERGED_KEY ? null : (
          <Notice tone="danger" action={<DismissButton onDismiss={clear} />}>
            {failure.sentence}
          </Notice>
        )}
        {sources.some((source) => source.refreshFailed) ? (
          <BoardAlert tone="warn">{REFRESH_WARNING}</BoardAlert>
        ) : null}
        {sources.map((source) => (
          <CliBanner key={source.serverId} data={source} />
        ))}
        {waitingForSetup || guideArriving || guide !== null ? null : setup === null ||
          setup.next === null ||
          several ? null : (
          <SetupPointer next={setup.next} />
        )}
      </div>
      {waitingForSetup || guideArriving ? null : guide === null ? (
        <>
          {emptyBoard ? (
            epicFiltered ? (
              <BoardEpicEmpty />
            ) : filter !== null && hiddenByFilter > 0 ? (
              <BoardFilteredEmpty projectName={filter.name} hidden={hiddenByFilter} />
            ) : (
              <BoardEmpty />
            )
          ) : (
            <BoardDnd
              scrolls={hoveredBar === null && peeked === null}
              onStart={(started) => {
                setDragging(true);
                lifting.onStart(started);
              }}
              onDrop={() => {
                setDragging(false);
                setPeeked(null);
                lifting.onDrop();
              }}
              onCancel={() => {
                setDragging(false);
                setPeeked(null);
                lifting.onCancel();
              }}
              overlay={
                liftedCard === undefined ? null : (
                  <div className="rumo-lifted" data-lifted="true">
                    <DragLabel
                      label={
                        planned === null
                          ? null
                          : labelOf(planned, liftedCard.task.priority, mover.namesFor(liftedCard))
                      }
                    />
                    <CardFace
                      card={liftedCard}
                      now={now}
                      projectName={projectNameFor(liftedCard)}
                      serverName={serverNameFor(liftedCard)}
                      usageHoldUntil={usageHoldFor(liftedCard)}
                      offline={offlineFor(liftedCard)}
                      unseen={isUnseenCard(liftedCard)}
                      lifted
                    />
                  </div>
                )
              }
            >
              <div className="rumo-board">{body}</div>
            </BoardDnd>
          )}
        </>
      ) : (
        <SetupGuide
          state={guide}
          titleOrder={2}
          onSkip={skip}
          onLeave={() => setGuideShown(false)}
          onTaskCreated={setGuideTaskId}
        />
      )}
      <ProposalStartDialog
        proposal={
          mover.pending === null
            ? null
            : {
                id: mover.pending.card.task.id,
                title: mover.pending.card.title,
                text: mover.pending.prompt.text,
                blockers: mover.pending.card.blockers,
              }
        }
        onClose={mover.cancelStart}
        onStart={(text) => void mover.start(text)}
        onStartAnyway={(text) => void mover.start(text, true)}
        onOpenTask={() => {
          if (mover.pending !== null) openOnServer(mover.pending.card);
        }}
      />
    </Stack>
  );
}
