import { useMatch } from 'react-router';

import { TASK_ROUTE } from '../tasks/task-origin.js';
import { useCompactShell } from './layout-tier.js';
import { useShellState } from './shell-state.js';

export const BOTTOM_BAR_HEIGHT = 'var(--rumo-bottom-bar-h)';

export function useBottomBar(): boolean {
  const compact = useCompactShell();
  const { reduced } = useShellState();
  const onTask = useMatch(TASK_ROUTE) !== null;
  return compact && !reduced && !onTask;
}
