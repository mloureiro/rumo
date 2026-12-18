import { useSyncExternalStore } from 'react';

import type { ThemeId } from './theme-choice.js';

let pending: ThemeId | null = null;
const listeners = new Set<() => void>();

export const setPendingTheme = (id: ThemeId | null): void => {
  pending = id;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const usePendingTheme = (): ThemeId | null => useSyncExternalStore(subscribe, () => pending);
