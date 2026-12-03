import type { TaskStatus } from '@rumo/contract';
import { useCallback, useEffect, useRef, useState } from 'react';

import { deviceStore } from '../../storage/index.js';

export const BOARD_COLUMNS_KEY = 'board-columns';

export type ColumnState = 'full' | 'slice' | 'rail';
export type RestorableState = Exclude<ColumnState, 'rail'>;
export type WidthKey = 'todo' | 'running' | 'needsMe' | 'done';

export const WIDTH_KEYS: readonly WidthKey[] = ['todo', 'running', 'needsMe', 'done'];

export interface ColumnStates {
  readonly todo: ColumnState;
  readonly running: ColumnState;
  readonly needsMe: ColumnState;
  readonly done: ColumnState;
  readonly restore: Readonly<Record<WidthKey, RestorableState>>;
}

export const TRACK_FR = { full: 4, slice: 1 } as const;

export const DEFAULT_COLUMN_STATES: ColumnStates = {
  todo: 'full',
  running: 'full',
  needsMe: 'full',
  done: 'slice',
  restore: { todo: 'full', running: 'full', needsMe: 'full', done: 'slice' },
};

const WIDTH_KEY_OF: Readonly<Partial<Record<TaskStatus, WidthKey>>> = {
  todo: 'todo',
  running: 'running',
  waiting: 'running',
  'needs-me': 'needsMe',
  done: 'done',
};

export const widthKeyOf = (status: TaskStatus): WidthKey | null => WIDTH_KEY_OF[status] ?? null;

export const trackSize = (state: ColumnState): string => {
  return state === 'rail' ? 'var(--rumo-board-rail)' : `minmax(0, ${TRACK_FR[state]}fr)`;
};

export function trackSizes(states: readonly ColumnState[]): string[] {
  if (states.includes('full')) return states.map(trackSize);
  const rails = states.filter((state) => state === 'rail').length;
  const open = states.length - rails;
  const quarter = `calc((100% - ${rails} * var(--rumo-board-rail) - ${states.length - 1} * var(--rumo-space-3)) / ${open * TRACK_FR.full})`;
  return states.map((state) => (state === 'rail' ? trackSize(state) : quarter));
}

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
  return {
    todo: stateOf('todo'),
    running: stateOf('running'),
    needsMe: stateOf('needsMe'),
    done: stateOf('done'),
    restore: {
      todo: restoreOf('todo'),
      running: restoreOf('running'),
      needsMe: restoreOf('needsMe'),
      done: restoreOf('done'),
    },
  };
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

export function useColumnStates(): ColumnStateControls {
  const [states, setStates] = useState(() =>
    parseColumnStates(deviceStore().get(BOARD_COLUMNS_KEY)),
  );
  const first = useRef(states);

  useEffect(() => {
    if (states !== first.current) deviceStore().set(BOARD_COLUMNS_KEY, JSON.stringify(states));
  }, [states]);

  const set = useCallback(
    (key: WidthKey, next: ColumnState) =>
      setStates((current) => withColumnState(current, key, next)),
    [],
  );
  const restore = useCallback(
    (key: WidthKey) => setStates((current) => restoredColumn(current, key)),
    [],
  );
  return { states, set, restore };
}
