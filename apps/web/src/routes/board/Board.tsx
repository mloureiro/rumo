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

import {
  DismissButton,
  LoadFailed,
  LoadingWords,
  Notice,
  failureSentence,
  useFailure,
  useToasts,
} from '../../components/index.js';
import { LastRead } from '../../components/LastRead.js';
import { useLayoutTier } from '../../components/layout-tier.js';
import { useBoardRead } from '../../components/nav-counts.js';
import {
  offlineMachine,
  usageHoldUntil,
  type OfflineMachine,
} from '../../components/machines/index.js';
import type { BoardData } from './board-data.js';
import type { SourceData } from './BoardSources.js';
import {
  BOARD_TRACKS,
  boxLabel,
  boxOf,
  groupByBox,
  PHONE_SECTIONS,
  withoutIdleBoxes,
  type BoardBox,
} from './boxes.js';
import { useMoveMerged } from './move-merged.js';
import { BoardEmpty } from './BoardEmpty.js';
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
import { readTimeText } from '../../time/format.js';
import { isNotAnswering, useServers } from '../../servers/index.js';
import { readState } from '../../tasks/board-read.js';
import { newestFirst } from '../../tasks/closed-cards.js';
import { canDropOn } from './columns.js';
import { DragLabel, labelOf, useHeldSpace, useLifting, useMove } from '../moving/index.js';
import { DragHint } from '../moving/DragHint.js';
import { refusalOf } from '../moving/drag-plan.js';
import { MoveProvider } from '../moving/MoveProvider.js';
import { useMoveControls } from '../moving/use-move-controls.js';
import { useListActions } from '../list/list-actions.js';
import {
  trackSize,
  widthKeyOf,
  type ColumnState,
  type ColumnStateControls,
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

export function TaskWarnings(props: { readonly sources: readonly SourceData[] }): ReactNode {
  const { sources } = props;
  const never = sources.filter((source) => source.neverLoaded);
  const { viewed, connectionOf } = useServers();
  const { shownAt } = useBoardRead();
  const now = useNow(5_000);
  const inTrouble = sources.filter(
    (source) =>
      !isNotAnswering(connectionOf(source.serverId)) &&
      readState({ readAt: source.readAt, failed: source.refreshFailed, shownAt, now }) === 'old',
  );
  return (
    <>
      {never.length === 0 ? null : never.length === sources.length ? (
        <TasksNotLoaded
          source={never[0] as SourceData}
          lead="The tasks could not be loaded."
          onRetry={() => Promise.all(never.map((source) => source.reload()))}
        />
      ) : (
        never.map((source) => (
          <TasksNotLoaded
            key={source.serverId}
            source={source}
            lead={`The tasks of ${source.serverName} could not be loaded.`}
            onRetry={source.reload}
          />
        ))
      )}
      {inTrouble.map((source) => (
        <BoardAlert key={source.serverId} tone="warn">
          Could not refresh {viewed.length > 1 ? `the tasks of ${source.serverName}` : 'the board'}.
          Showing the last cards received, read at {readTimeText(source.readAt, now)}. Retrying.
        </BoardAlert>
      ))}
    </>
  );
}

function TasksNotLoaded(props: {
  readonly source: SourceData;
  readonly lead: string;
  readonly onRetry: () => Promise<unknown>;
}): ReactNode {
  const { source, lead } = props;
  return (
    <LoadFailed onRetry={props.onRetry}>
      <div className="rumo-notice-title">{lead}</div>
      {failureSentence('', source.loadError).trim()}
    </LoadFailed>
  );
}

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

export type ExpandedSections = Readonly<Partial<Record<BoardBox, boolean>>>;

const dropStatusOf = (track: readonly BoardBox[]): TaskStatus | undefined =>
  track.filter(isStatus).find(canDropOn);

const isStatus = (box: BoardBox): box is TaskStatus =>
  box !== 'proposals' && box !== 'blocked' && box !== 'closed';

function TrackRest(props: { readonly status: TaskStatus }): ReactNode {
  return (
    <div
      className="rumo-track-rest"
      data-rest={props.status}
      data-drop={props.status}
      data-drop-end="true"
    />
  );
}

export function Board(props: {
  readonly sources: readonly SourceData[];
  readonly showServers?: boolean;
  readonly columns: ColumnStateControls;
  readonly expanded: ExpandedSections;
  readonly onExpand: (section: BoardBox, open: boolean) => void;
}): ReactNode {
  const { sources, columns } = props;
  const now = useNow();
  const tier = useLayoutTier();
  const [dragging, setDragging] = useState(false);
  const { failure, report, clear } = useFailure<string>();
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
      const source = sourceOf(card);
      return source === undefined
        ? null
        : usageHoldUntil(card.task, source.machines, source.onlineWithinSeconds, now);
    },
    [sourceOf, now],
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
  const toasts = useToasts();
  const { reopenClosed } = useListActions();
  const reopen = useCallback(
    async (card: BoardCard): Promise<void> => {
      const source = sourceOf(card);
      if (source === undefined) return;
      const failed = await reopenClosed(source, card);
      if (failed !== null) {
        report(failed, cardUid(card));
        return;
      }
      const landing = boxOf({ ...card, task: { ...card.task, closed: false } });
      toasts.confirm(`${card.title} reopened. It is in ${boxLabel(landing)}.`);
    },
    [sourceOf, reopenClosed, report, toasts],
  );
  const errorFor = useCallback(
    (card: BoardCard): string | null => (failure?.key === cardUid(card) ? failure.sentence : null),
    [failure],
  );

  const lifting = useLifting({ cards, boxes: groups, mover, report, clear });
  const { target, planned, card: liftedCard, refresh } = lifting;
  const boxOrder = useMemo(() => (tier === 'phone' ? PHONE_SECTIONS : BOARD_TRACKS.flat()), [tier]);
  const controls = useMoveControls({
    cards,
    boxes: groups,
    mover,
    order: boxOrder,
    report,
    clear,
    onReopen: (card) => void reopen(card),
  });
  const keys = controls.keyboard;
  const keyed = keys.planned !== null && keys.planned.kind !== 'refuse' ? keys.planned : null;
  const keyedTrack = keyed === null ? null : widthKeyOf(keyed.box);
  const originTrack = keys.card === undefined ? null : widthKeyOf(boxOf(keys.card));
  const peeks = (key: WidthKey): boolean =>
    peeked === key || (keyedTrack === key && key !== 'closed');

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

  const { state: setup, unavailable: setupUnavailable } = useSetup();
  const { skipped, skip } = useSetupSkip();
  const waitingForSetup = boardWaitsForSetup({
    setupResolved: setup !== null,
    setupUnavailable,
    skipped,
    several,
  });
  const unloaded = sources.length > 0 && sources.every((source) => source.neverLoaded);
  const loading =
    !unloaded && (waitingForSetup || sources.every((source) => source.cards === undefined));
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
  const closedCounted = sources.every((source) => source.closed.cards !== undefined);
  const refusalFor = (box: BoardBox): string | null =>
    liftedCard === undefined ? null : refusalOf(boxOf(liftedCard), box);
  const isShown = (box: BoardBox): boolean => {
    if (tier === 'phone') return props.expanded[box] ?? true;
    const key = widthKeyOf(box);
    return columns.states[key] !== 'rail' || peeks(key);
  };
  const keyedLabel =
    keyed === null || keys.card === undefined
      ? null
      : labelOf(keyed, keys.card.task.priority, mover.namesFor(keys.card));
  const keyedPlace = keyed !== null && keyed.writes && isShown(keyed.box) ? keyed : null;
  const held =
    keys.uid === null ? null : { uid: keys.uid, note: keyedPlace === null ? keyedLabel : null };
  const space = useHeldSpace(
    lifting.uid !== null,
    planned !== null && planned.kind !== 'refuse' && isShown(planned.box) ? planned : null,
  );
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
      lifted={space === null ? null : lifting.uid}
      dragging={lifting.uid !== null || keys.uid !== null}
      held={held}
      over={
        (target?.box === box && planned !== null && planned.kind !== 'refuse') ||
        keyedPlace?.box === box
      }
      refusal={refusalFor(box)}
      place={
        space?.box === box
          ? { index: space.index, height: lifting.height, empty: space.empty }
          : keyedPlace?.box === box
            ? { index: keyedPlace.index, height: keys.height, label: keyedLabel }
            : null
      }
      {...(box === 'proposals' && !loading ? { unseen } : {})}
      {...(box === 'closed' ? { failures: closedFailures } : {})}
      {...(box === 'needs-me' && !loading
        ? {
            mergedCount: merged.count,
            onMoveMerged: () => void merged.run(),
            mergedServer: merged.silentServer,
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
  const guideArriving =
    guideAllowed && setup.guided && emptyBoard && unfiltered && !guideShown && refreshing;
  const phone = tier === 'phone';
  const shapesShown = loading || (closedLoading && isShown('closed'));
  const tracks = withoutIdleBoxes(BOARD_TRACKS, groups);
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
    if (props.expanded[box] === false) flushSync(() => props.onExpand(box, true));
    const section = document.querySelector<HTMLElement>(
      `.rumo-board-sections [data-column="${box}"]`,
    );
    section?.querySelector<HTMLElement>('.rumo-col-head')?.focus({ preventScroll: true });
    section?.scrollIntoView({ block: 'start' });
  };

  const phoneSection = (box: BoardBox): ReactNode => {
    const open = props.expanded[box];
    if (open === undefined) return columnFor(box, { layout: 'section' });
    return columnFor(box, {
      layout: 'section',
      collapsed: !open,
      onToggle: () => props.onExpand(box, !open),
    });
  };

  const trackView = (track: readonly BoardBox[]): ReactNode => {
    const first = track[0] as BoardBox;
    const key = widthKeyOf(first);
    const stored = widthOf(track);
    const width = stored === 'rail' && peeks(key) ? 'peek' : stored;
    const dropStatus = dropStatusOf(track);
    const rest =
      dropStatus === undefined || track.at(-1) !== dropStatus ? null : (
        <TrackRest status={dropStatus} />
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
        data-open={
          width === 'slice' && (slices.isOpen(key) || keyedTrack === key) ? 'true' : undefined
        }
        data-lift={
          keyedTrack !== null && originTrack === key && keyedTrack !== key ? 'away' : undefined
        }
        onClickCapture={width === 'slice' ? (event) => slices.tap(key, event) : undefined}
      >
        {width === 'rail' ? (
          <ColumnRail
            sections={track.map((box) => ({
              box,
              count: (box === 'closed' ? !closedCounted : loading) ? null : groups[box].length,
              unseen: box === 'proposals' && !loading ? unseen : 0,
            }))}
            drop={dropStatus ?? first}
            over={hoveredBar === key && planned !== null && planned.kind !== 'refuse'}
            refusing={refusalFor(dropStatus ?? first) !== null}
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
      const sections = withoutIdleBoxes([PHONE_SECTIONS], groups)[0] ?? [];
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
    <MoveProvider controls={controls} mover={mover}>
      <Stack gap="sm" className="rumo-board-stack">
        {tier === 'phone' ? <LastRead placement="page" /> : null}
        <div className="rumo-board-above" data-unloaded={unloaded ? 'true' : undefined}>
          {failure?.key !== MERGED_KEY ? null : (
            <Notice tone="danger" action={<DismissButton onDismiss={clear} />}>
              {failure.sentence}
            </Notice>
          )}
          <TaskWarnings sources={sources} />
          {sources.map((source) => (
            <CliBanner key={source.serverId} data={source} />
          ))}
          {waitingForSetup || guideArriving || guide !== null ? null : setup === null ||
            setup.next === null ||
            several ? null : (
            <SetupPointer next={setup.next} />
          )}
        </div>
        {guideArriving || unloaded ? null : guide === null ? (
          <>
            {emptyBoard && !waitingForSetup && !epicFiltered && filter === null ? (
              <BoardEmpty />
            ) : (
              <BoardDnd
                scrolls={hoveredBar === null && peeked === null}
                onStart={(started) => {
                  keys.cancel();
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
                {liftedCard === undefined ? null : <DragHint title={liftedCard.title} />}
                <div className="rumo-board">
                  {shapesShown ? <LoadingWords /> : null}
                  {body}
                </div>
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
      </Stack>
    </MoveProvider>
  );
}
