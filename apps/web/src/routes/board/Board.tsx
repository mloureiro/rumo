import { Box, Stack } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  DismissButton,
  Notice,
  failureSentence,
  useFailure,
  WHEN_RUNNING,
} from '../../components/index.js';
import { useLayoutTier } from '../../components/layout-tier.js';
import { offlineMachine, type OfflineMachine } from '../../components/machines/index.js';
import { useBoardActions, type BoardData, type MoveFailure } from './board-data.js';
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
import {
  BOARD_TRACKS,
  PHONE_SECTIONS,
  canDropOn,
  groupByStatus,
  moveFor,
  withoutIdleWaiting,
  type DropTarget,
  type MoveRequest,
} from './columns.js';
import {
  trackSizes,
  useColumnStates,
  widthKeyOf,
  type ColumnState,
  type WidthKey,
} from './column-state.js';
import { CardFace } from './CardFace.js';
import { useUnseenCard } from './CardView.js';
import { ColumnRail } from './ColumnRail.js';
import { ColumnView, type ColumnViewProps } from './ColumnView.js';
import { ColumnWidthMenu } from './ColumnWidthMenu.js';
import { BoardDnd } from './drag.js';
import { isMergedOnly } from './badges.js';
import { useSliceOpen } from './slice-open.js';
import { useSliceShift } from './slice-shift.js';

const moveSentence = (title: string, { cause }: MoveFailure, toDone: boolean): string =>
  failureSentence(`Couldn't move ${title}${toDone ? ' to Done' : ''}.`, cause, WHEN_RUNNING);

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

export function Board(props: {
  readonly sources: readonly BoardData[];
  readonly showServers?: boolean;
}): ReactNode {
  const { sources } = props;
  const actions = useBoardActions();
  const now = useNow();
  const tier = useLayoutTier();
  const [dragging, setDragging] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const { failure: moveFailure, report, clear } = useFailure();
  const columns = useColumnStates();
  const slices = useSliceOpen(dragging);
  const tracksRef = useRef<HTMLDivElement>(null);
  const several = props.showServers === true || sources.length > 1;
  const cards = useMemo(() => sources.flatMap((source) => source.cards ?? []), [sources]);
  const groups = useMemo(() => groupByStatus(cards), [cards]);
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

  const onDrop = useCallback(
    async (activeId: string, target: DropTarget): Promise<void> => {
      const card = cards.find((candidate) => cardUid(candidate) === activeId);
      const source = card === undefined ? undefined : sourceOf(card);
      if (card === undefined || source === undefined || !canDropOn(target.status)) return;
      const sameServer = (other: BoardCard): boolean => other.serverId === card.serverId;
      const requested = moveFor(activeId, target, groups[target.status].filter(sameServer));
      if (requested === null) return;
      const anchor = (uid: string | undefined): string | undefined =>
        cards.find((other) => cardUid(other) === uid && sameServer(other))?.task.id;
      const beforeId = anchor(requested.beforeId);
      const afterId = anchor(requested.afterId);
      const move: MoveRequest = {
        id: card.task.id,
        status: requested.status,
        ...(beforeId === undefined ? {} : { beforeId }),
        ...(afterId === undefined ? {} : { afterId }),
      };
      const failed = await actions.move(source, move);
      if (failed === null) clear();
      else report(moveSentence(card.title, failed, false));
    },
    [cards, groups, sourceOf, actions, report, clear],
  );

  const merged = groups['needs-me'].filter(isMergedOnly);
  const [movingMerged, setMovingMerged] = useState<number | undefined>(undefined);
  const moveMerged = async (): Promise<void> => {
    setMovingMerged(merged.length);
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
      setTimeout(() => setMovingMerged(undefined), 0);
    }
  };

  const loading = sources.every((source) => source.cards === undefined);
  const settled = sources.every((source) => source.cards !== undefined);
  const columnFor = (status: TaskStatus, extra: Partial<ColumnViewProps> = {}): ReactNode => (
    <ColumnView
      key={status}
      status={status}
      cards={groups[status]}
      now={now}
      loading={loading}
      projectNameFor={projectNameFor}
      serverNameFor={serverNameFor}
      usageHoldFor={usageHoldFor}
      offlineFor={offlineFor}
      {...(status === 'needs-me'
        ? {
            mergedCount: merged.length,
            onMoveMerged: () => void moveMerged(),
            ...(movingMerged === undefined ? {} : { movingMerged }),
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
  const desktop = tier === 'desktop';
  const tracks = withoutIdleWaiting(BOARD_TRACKS, groups);
  const keyOf = (track: readonly TaskStatus[]): WidthKey | null => {
    const first = track[0];
    return desktop && first !== undefined ? widthKeyOf(first) : null;
  };
  const widthOf = (track: readonly TaskStatus[]): ColumnState => {
    const key = keyOf(track);
    return key === null ? 'full' : columns.states[key];
  };
  useSliceShift(
    tracksRef,
    [tier, emptyBoard, waitingForSetup, guide !== null, ...tracks.map(widthOf)].join(','),
  );

  const controlFor = (status: TaskStatus, key: WidthKey | null): ReactNode =>
    key === null || status === 'waiting' ? undefined : (
      <ColumnWidthMenu
        column={key}
        current={columns.states[key]}
        onChange={(next) => columns.set(key, next)}
        onOpenChange={(open) => slices.hold(key, open)}
      />
    );

  const body = ((): ReactNode => {
    if (tier === 'phone') {
      return (
        <div className="rumo-board-sections">
          {withoutIdleWaiting([PHONE_SECTIONS], groups)[0]?.map((status) =>
            columnFor(
              status,
              status === 'done'
                ? {
                    layout: 'section',
                    collapsed: !doneOpen,
                    onToggle: () => setDoneOpen(!doneOpen),
                  }
                : { layout: 'section' },
            ),
          )}
        </div>
      );
    }
    return (
      <Box
        ref={tracksRef}
        className="rumo-board-tracks"
        data-tier={tier}
        style={
          desktop ? { '--board-columns': trackSizes(tracks.map(widthOf)).join(' ') } : undefined
        }
        {...(tier === 'tablet' ? { tabIndex: 0, role: 'region', 'aria-label': 'Board' } : {})}
      >
        {tracks.map((track) => {
          const key = keyOf(track);
          const width = widthOf(track);
          const first = track[0];
          return (
            <div
              key={track.join('+')}
              className="rumo-board-track"
              data-paired={track.length > 1 ? 'true' : undefined}
              data-width={desktop ? width : undefined}
              data-width-key={key ?? undefined}
              data-open={
                key !== null && width === 'slice' && slices.isOpen(key) ? 'true' : undefined
              }
              onClickCapture={
                key !== null && width === 'slice' ? (event) => slices.tap(key, event) : undefined
              }
            >
              {width === 'rail' && key !== null && first !== undefined ? (
                <ColumnRail
                  status={first}
                  count={groups[first].length}
                  waiting={groups.waiting.length}
                  onRestore={() => columns.restore(key)}
                />
              ) : (
                track.map((status) => columnFor(status, { control: controlFor(status, key) }))
              )}
            </div>
          );
        })}
      </Box>
    );
  })();

  return (
    <Stack gap="sm">
      {moveFailure === null ? null : (
        <Notice tone="danger" action={<DismissButton onDismiss={clear} />}>
          {moveFailure.sentence}
        </Notice>
      )}
      {sources.some((source) => source.refreshFailed) ? (
        <BoardAlert tone="warn">{REFRESH_WARNING}</BoardAlert>
      ) : null}
      {sources.map((source) => (
        <CliBanner key={source.serverId} data={source} />
      ))}
      {waitingForSetup || guideArriving ? null : guide === null ? (
        <>
          {setup === null || setup.next === null || several ? null : (
            <SetupPointer next={setup.next} />
          )}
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
              onDrop={(id, target) => void onDrop(id, target)}
              onDragging={setDragging}
              overlay={(id) => {
                const card = cards.find((candidate) => cardUid(candidate) === id);
                return card === undefined ? null : (
                  <CardFace
                    card={card}
                    now={now}
                    projectName={projectNameFor(card)}
                    serverName={serverNameFor(card)}
                    usageHoldUntil={usageHoldFor(card)}
                    offline={offlineFor(card)}
                    unseen={isUnseenCard(card)}
                    lifted
                  />
                );
              }}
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
    </Stack>
  );
}
