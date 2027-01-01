import { useMemo, useState, useSyncExternalStore } from 'react';

import { deviceStore } from '../../storage/index.js';
import type { BoardBox } from './boxes.js';

export const BOARD_COLUMNS_KEY = 'board-columns';

export type ColumnState = 'full' | 'slice' | 'rail';
export type RestorableState = Exclude<ColumnState, 'rail'>;
export type WidthKey = 'backlog' | 'todo' | 'running' | 'needsMe' | 'done' | 'closed';

export const WIDTH_KEYS: readonly WidthKey[] = [
  'backlog',
  'todo',
  'running',
  'needsMe',
  'done',
  'closed',
];

export type ColumnStates = Readonly<Record<WidthKey, ColumnState>> & {
  readonly restore: Readonly<Record<WidthKey, RestorableState>>;
};

export const DEFAULT_COLUMN_STATES: ColumnStates = {
  backlog: 'slice',
  todo: 'full',
  running: 'full',
  needsMe: 'full',
  done: 'slice',
  closed: 'rail',
  restore: {
    backlog: 'slice',
    todo: 'full',
    running: 'full',
    needsMe: 'full',
    done: 'slice',
    closed: 'full',
  },
};

const CLOSED_EPIC_COLUMN_STATES: ColumnStates = {
  ...DEFAULT_COLUMN_STATES,
  backlog: 'rail',
  todo: 'rail',
  running: 'rail',
  needsMe: 'rail',
  done: 'rail',
  closed: 'full',
};

const WIDTH_KEY_OF: Readonly<Record<BoardBox, WidthKey>> = {
  proposals: 'backlog',
  backlog: 'backlog',
  todo: 'todo',
  blocked: 'todo',
  running: 'running',
  waiting: 'running',
  'needs-me': 'needsMe',
  done: 'done',
  closed: 'closed',
};

export const widthKeyOf = (box: BoardBox): WidthKey => WIDTH_KEY_OF[box];

const TRACK_SIZES: Readonly<Record<ColumnState, string>> = {
  full: 'minmax(var(--rumo-board-column-min), 1fr)',
  slice: 'var(--rumo-board-slice)',
  rail: 'var(--rumo-board-rail)',
};

export const trackSize = (state: ColumnState): string => TRACK_SIZES[state];

const isState = (value: unknown): value is ColumnState =>
  value === 'full' || value === 'slice' || value === 'rail';

const isRestorable = (value: unknown): value is RestorableState =>
  value === 'full' || value === 'slice';

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

export function parseColumnStates(raw: string | null): ColumnStates {
  if (raw === null) return DEFAULT_COLUMN_STATES;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_COLUMN_STATES;
  }
  const record = asRecord(value);
  const restore = asRecord(record['restore']);
  const stateOf = (key: WidthKey): ColumnState => {
    const stored = record[key];
    return isState(stored) ? stored : DEFAULT_COLUMN_STATES[key];
  };
  const restoreOf = (key: WidthKey): RestorableState => {
    const stored = restore[key];
    return isRestorable(stored) ? stored : DEFAULT_COLUMN_STATES.restore[key];
  };
  const byKey = <T>(read: (key: WidthKey) => T): Record<WidthKey, T> =>
    Object.fromEntries(WIDTH_KEYS.map((key) => [key, read(key)])) as Record<WidthKey, T>;
  return { ...byKey(stateOf), restore: byKey(restoreOf) };
}

export function withColumnState(
  states: ColumnStates,
  key: WidthKey,
  next: ColumnState,
): ColumnStates {
  const current = states[key];
  if (current === next) return states;
  const before: RestorableState = current === 'rail' ? states.restore[key] : current;
  return {
    ...states,
    [key]: next,
    restore: next === 'rail' ? { ...states.restore, [key]: before } : states.restore,
  };
}

export const restoredColumn = (states: ColumnStates, key: WidthKey): ColumnStates =>
  withColumnState(states, key, states.restore[key]);

export interface ColumnStateControls {
  readonly states: ColumnStates;
  readonly set: (key: WidthKey, next: ColumnState) => void;
  readonly restore: (key: WidthKey) => void;
}

const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const storedStates = (): string | null => deviceStore().get(BOARD_COLUMNS_KEY);

function update(change: (states: ColumnStates) => ColumnStates): void {
  const current = parseColumnStates(storedStates());
  const next = change(current);
  if (next === current) return;
  deviceStore().set(BOARD_COLUMNS_KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

const set = (key: WidthKey, next: ColumnState): void =>
  update((states) => withColumnState(states, key, next));

const restore = (key: WidthKey): void => update((states) => restoredColumn(states, key));

export function useColumnStates(): ColumnStateControls {
  const raw = useSyncExternalStore(subscribe, storedStates);
  const states = useMemo(() => parseColumnStates(raw), [raw]);
  return { states, set, restore };
}

export function useClosedEpicColumns(): ColumnStateControls {
  const [states, setStates] = useState(CLOSED_EPIC_COLUMN_STATES);
  return useMemo(
    () => ({
      states,
      set: (key, next) => setStates((current) => withColumnState(current, key, next)),
      restore: (key) => setStates((current) => restoredColumn(current, key)),
    }),
    [states],
  );
}
