import { useMatch } from 'react-router';

import { useCompactShell } from './layout-tier.js';
import { useShellState } from './shell-state.js';

export const BOTTOM_BAR_HEIGHT = '64px';

export function useBottomBar(): boolean {
  const compact = useCompactShell();
  const { reduced } = useShellState();
  const onTask = useMatch('/tasks/:id') !== null;
  return compact && !reduced && !onTask;
}
