import { Box, Stack } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';

import { Warning } from '../../components/icons.js';
import { useLayoutTier } from '../../components/layout-tier.js';
import { useBoardActions, usePromptOf, type BoardData } from './board-data.js';
import { BoardEmpty, BoardFilteredEmpty } from './BoardEmpty.js';
import './board.css';
import type { CardEditValue } from './CardEditDialog.js';
import {
  cardUid,
  offlineMachine,
  sealIcon,
  sealLabels,
  sealPromptAsUser,
  type BoardCard,
  type OfflineMachine,
  type OpenedPrompt,
} from './card-model.js';
import { useNow } from './clock.js';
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
import { ColumnRail } from './ColumnRail.js';
import { ColumnView, type ColumnViewProps } from './ColumnView.js';
import { ColumnWidthMenu } from './ColumnWidthMenu.js';
import { BoardDnd, selectionReleased } from './drag.js';
import { isMergedOnly } from './badges.js';
import { ProposalStartDialog } from './ProposalStartDialog.js';
import { useSliceOpen } from './slice-open.js';
import { useSliceShift } from './slice-shift.js';

export const REFRESH_WARNING =
  'Could not refresh the board. Showing the last cards received; retrying.';

const ONLY_LAYOUT: readonly (readonly TaskStatus[])[] = [
  ['backlog'],
  ['todo'],
  ['running'],
  ['waiting'],
  ['needs-me'],
  ['done'],
];

interface PendingStart {
  readonly source: BoardData;
  readonly card: BoardCard;
  readonly move: MoveRequest;
  readonly prompt: OpenedPrompt;
}

function BoardAlert(props: { readonly title?: string; readonly children: ReactNode }): ReactNode {
  return (
    <div className="rumo-board-notice rumo-board-alert" role="alert">
      <Warning size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
      <div>
        {props.title === undefined ? null : <strong>{props.title}</strong>} {props.children}
      </div>
    </div>
  );
}

export function CliBanner(props: { readonly data: BoardData }): ReactNode {
  const names = props.data.machines.filter((machine) => machine.incompatible).map((m) => m.name);
  if (names.length === 0) return null;
  return (
    <BoardAlert title="CLI no longer accepted">
      The CLI on {names.join(', ')} is no longer accepted by this server. Update it on{' '}
      {names.length === 1 ? 'that machine' : 'those machines'} so it can take tasks again.
    </BoardAlert>
  );
}

export function Board(props: {
  readonly only?: readonly TaskStatus[];
  readonly sources: readonly BoardData[];
  readonly showServers?: boolean;
}): ReactNode {
  const { sources, only } = props;
  const actions = useBoardActions();
  const promptOf = usePromptOf();
  const now = useNow();
  const tier = useLayoutTier();
  const [dragging, setDragging] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [pending, setPending] = useState<PendingStart | null>(null);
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
      const names = sourceOf(card)?.projectNames ?? null;
      return names !== null && names.size > 1 ? (names.get(card.task.projectId) ?? null) : null;
    },
    [sourceOf],
  );
  const serverNameFor = useCallback(
    (card: BoardCard): string | null => (several ? (sourceOf(card)?.serverName ?? null) : null),
    [several, sourceOf],
  );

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
      if (card.task.proposed && card.task.status === 'backlog' && target.status === 'todo') {
        const [prompt] = await Promise.all([promptOf(source, card), selectionReleased()]);
        if (prompt !== null) {
          setPending({ card, move, prompt, source });
          return;
        }
      }
      await actions.move(source, move);
    },
    [cards, groups, sourceOf, actions, promptOf],
  );

  const editCard = useCallback(
    async (card: BoardCard, value: CardEditValue): Promise<void> => {
      const source = sourceOf(card);
      if (source === undefined) return;
      const id = card.task.id;
      await actions.configure(source, {
        id,
        ...(value.icon === undefined
          ? {}
          : { icon: value.icon === null ? null : await sealIcon(source.keys, id, value.icon) }),
        ...(value.labels === undefined
          ? {}
          : {
              labels:
                value.labels === null ? null : await sealLabels(source.keys, id, value.labels),
            }),
      });
    },
    [actions, sourceOf],
  );
  const onEdit = useCallback(
    (card: BoardCard, value: CardEditValue): void => void editCard(card, value),
    [editCard],
  );

  const merged = groups['needs-me'].filter(isMergedOnly);
  const moveMerged = async (): Promise<void> => {
    for (const card of merged) {
      const source = sourceOf(card);
      if (source !== undefined) await actions.done(source, card.task.id);
    }
  };

  const start = async (text: string): Promise<void> => {
    if (pending === null) return;
    const { card, move, prompt, source } = pending;
    setPending(null);
    const startInput = await sealPromptAsUser(source.keys, card.task.id, prompt.shape, text);
    await actions.move(source, { ...move, startInput });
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
      onEdit={onEdit}
      {...(status === 'needs-me'
        ? { mergedCount: merged.length, onMoveMerged: () => void moveMerged() }
        : {})}
      {...extra}
    />
  );

  const emptyBoard = only === undefined && settled && cards.length === 0;
  const filter = sources.find((source) => source.projectFilter !== null)?.projectFilter ?? null;
  const hiddenByFilter = sources.reduce(
    (sum, source) => sum + (source.projectFilter?.hidden ?? 0),
    0,
  );
  const workerless = sources.some((source) => source.workerless);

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
  useSliceShift(tracksRef, [tier, emptyBoard, ...tracks.map(widthOf)].join(','));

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
    if (only !== undefined) {
      const statuses = ONLY_LAYOUT.flat().filter((status) => only.includes(status));
      return (
        <div className="rumo-board-plain" tabIndex={0}>
          {statuses.map((status) => (
            <div key={status} className="rumo-board-track">
              {columnFor(status, { plain: true })}
            </div>
          ))}
        </div>
      );
    }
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
      {sources.some((source) => source.refreshFailed) ? (
        <BoardAlert>{REFRESH_WARNING}</BoardAlert>
      ) : null}
      {sources.map((source) => (
        <CliBanner key={source.serverId} data={source} />
      ))}
      {emptyBoard ? (
        filter !== null && hiddenByFilter > 0 ? (
          <BoardFilteredEmpty projectName={filter.name} hidden={hiddenByFilter} />
        ) : (
          <BoardEmpty workerless={workerless} />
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
                lifted
              />
            );
          }}
        >
          <div className="rumo-board">{body}</div>
        </BoardDnd>
      )}
      <ProposalStartDialog
        proposal={
          pending === null
            ? null
            : { id: pending.card.task.id, title: pending.card.title, text: pending.prompt.text }
        }
        onClose={() => setPending(null)}
        onStart={(text) => void start(text)}
      />
    </Stack>
  );
}
