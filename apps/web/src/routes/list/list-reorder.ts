import {
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DndContextProps,
  type DragStartEvent,
} from '@dnd-kit/core';
import type { Priority } from '@rumo/contract';
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';

import { PointerTypeSensor, releasedOver } from '../board/drag.js';

export interface ReorderRow {
  readonly uid: string;
  readonly id: string;
  readonly serverId: string | undefined;
  readonly priority: Priority;
  readonly title: string;
  readonly band?: string;
}

export interface Anchors {
  readonly afterId?: string;
  readonly beforeId?: string;
}

export interface KeyState {
  readonly from: number;
  readonly at: number;
}

export interface KeyResult {
  readonly state: KeyState | null;
  readonly commit: { readonly from: number; readonly to: number } | null;
  readonly handled: boolean;
}

export type LandingSide = 'before' | 'after';

const samePeers = (left: ReorderRow, right: ReorderRow): boolean =>
  left.serverId === right.serverId && left.priority === right.priority && left.band === right.band;

export function canDrop(rows: readonly ReorderRow[], from: number, to: number): boolean {
  const moving = rows[from];
  const target = rows[to];
  return from !== to && moving !== undefined && target !== undefined && samePeers(moving, target);
}

export function anchorsFor(rows: readonly ReorderRow[], from: number, to: number): Anchors | null {
  const moving = rows[from];
  const target = rows[to];
  if (moving === undefined || target === undefined || !canDrop(rows, from, to)) return null;
  const peers = rows.filter((row) => samePeers(row, moving));
  const next = peers.filter((row) => row !== moving);
  next.splice(peers.indexOf(target), 0, moving);
  const at = next.indexOf(moving);
  const above = next[at - 1];
  const below = next[at + 1];
  return {
    ...(above === undefined ? {} : { afterId: above.id }),
    ...(below === undefined ? {} : { beforeId: below.id }),
  };
}

export function neighboursOf(rows: readonly ReorderRow[], uid: string): Anchors {
  const moving = rows.find((row) => row.uid === uid);
  if (moving === undefined) return {};
  const peers = rows.filter((row) => samePeers(row, moving));
  const at = peers.indexOf(moving);
  const above = peers[at - 1];
  const below = peers[at + 1];
  return {
    ...(above === undefined ? {} : { afterId: above.id }),
    ...(below === undefined ? {} : { beforeId: below.id }),
  };
}

const stepFrom = (rows: readonly ReorderRow[], from: number, at: number, step: 1 | -1): number => {
  const moving = rows[from];
  if (moving === undefined) return at;
  for (let index = at + step; index >= 0 && index < rows.length; index += step) {
    const candidate = rows[index];
    if (candidate === undefined || candidate.priority !== moving.priority) break;
    if (samePeers(candidate, moving)) return index;
  }
  return at;
};

export function keyStep(
  rows: readonly ReorderRow[],
  state: KeyState | null,
  key: string,
  index: number,
): KeyResult {
  if (key === ' ') {
    if (state === null) return { state: { from: index, at: index }, commit: null, handled: true };
    return {
      state: null,
      commit: state.at === state.from ? null : { from: state.from, to: state.at },
      handled: true,
    };
  }
  if (state === null) return { state, commit: null, handled: false };
  if (key === 'Escape') return { state: null, commit: null, handled: true };
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const at = stepFrom(rows, state.from, state.at, key === 'ArrowDown' ? 1 : -1);
    return { state: { from: state.from, at }, commit: null, handled: true };
  }
  return { state, commit: null, handled: false };
}

export const announcement = (title: string, position: number, total: number): string =>
  `${title}, position ${position} of ${total}`;

interface PointerDrag {
  readonly uid: string;
  readonly over: string | null;
}

interface KeyDrag {
  readonly uid: string;
  readonly state: KeyState;
}

export interface ListReorder {
  readonly dndProps: Omit<DndContextProps, 'children'>;
  readonly draggingUid: string | null;
  readonly pickedUid: string | null;
  landingOf(uid: string): LandingSide | null;
  onKeyDown(uid: string): (event: KeyboardEvent<HTMLElement>) => void;
  onBlur(uid: string): () => void;
  move(from: number, to: number): void;
  readonly said: string;
}

export function useListReorder(
  rows: readonly ReorderRow[],
  onMove: (row: ReorderRow, anchors: Anchors) => void,
  say: (title: string, position: number, total: number) => string = announcement,
): ListReorder {
  const sensors = useSensors(useSensor(PointerTypeSensor));
  const [pointer, setPointer] = useState<PointerDrag | null>(null);
  const [keys, setKeys] = useState<KeyDrag | null>(null);
  const [said, setSaid] = useState('');
  const indexOf = useCallback((uid: string) => rows.findIndex((row) => row.uid === uid), [rows]);

  const commit = useCallback(
    (from: number, to: number): void => {
      const row = rows[from];
      const anchors = anchorsFor(rows, from, to);
      if (row === undefined || anchors === null) return;
      onMove(row, anchors);
      setSaid(say(row.title, to + 1, rows.length));
    },
    [rows, onMove, say],
  );

  const dndProps = useMemo(
    () => ({
      sensors,
      collisionDetection: pointerWithin,
      autoScroll: { threshold: { x: 0, y: 0.2 } },
      onDragStart: (event: DragStartEvent) =>
        setPointer({ uid: String(event.active.id), over: null }),
      onDragOver: (event: DragOverEvent) =>
        setPointer((current) =>
          current === null
            ? current
            : { uid: current.uid, over: event.over === null ? null : String(event.over.id) },
        ),
      onDragEnd: (event: DragEndEvent) => {
        setPointer(null);
        const over = releasedOver(event);
        if (over !== undefined) commit(indexOf(String(event.active.id)), indexOf(String(over.id)));
      },
      onDragCancel: () => setPointer(null),
    }),
    [sensors, commit, indexOf],
  );

  const onKeyDown = useCallback(
    (uid: string) => (event: KeyboardEvent<HTMLElement>) => {
      const index = indexOf(uid);
      const row = rows[index];
      if (row === undefined) return;
      const result = keyStep(rows, keys?.uid === uid ? keys.state : null, event.key, index);
      if (!result.handled) return;
      event.preventDefault();
      setKeys(result.state === null ? null : { uid, state: result.state });
      if (result.commit !== null) commit(result.commit.from, result.commit.to);
      else if (result.state !== null) setSaid(say(row.title, result.state.at + 1, rows.length));
      else setSaid(say(row.title, index + 1, rows.length));
    },
    [rows, keys, indexOf, commit, say],
  );

  const onBlur = useCallback(
    (uid: string) => () => setKeys((current) => (current?.uid === uid ? null : current)),
    [],
  );

  const dragging = pointer !== null;
  useEffect(() => {
    if (!dragging) return undefined;
    const hold = (event: TouchEvent): void => {
      if (event.cancelable) event.preventDefault();
    };
    window.addEventListener('touchmove', hold, { passive: false });
    return () => window.removeEventListener('touchmove', hold);
  }, [dragging]);

  const landingOf = (uid: string): LandingSide | null => {
    if (pointer !== null) {
      const from = indexOf(pointer.uid);
      const to = pointer.over === null ? -1 : indexOf(pointer.over);
      return pointer.over === uid && canDrop(rows, from, to)
        ? to > from
          ? 'after'
          : 'before'
        : null;
    }
    if (keys === null || keys.state.at === keys.state.from) return null;
    return rows[keys.state.at]?.uid === uid
      ? keys.state.at > keys.state.from
        ? 'after'
        : 'before'
      : null;
  };

  return {
    dndProps,
    draggingUid: pointer?.uid ?? null,
    pickedUid: keys?.uid ?? null,
    landingOf,
    onKeyDown,
    onBlur,
    move: commit,
    said,
  };
}
