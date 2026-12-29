import { useLocation } from 'react-router';

import { useKeys, type KeysState } from '../keys/index.js';
import { useServers, type ConnectionView } from '../servers/index.js';
import { MULTI_SERVER_PATHS } from './nav-items.js';

export const settingsBlocked = (
  view: ConnectionView | null,
  keyStatus: KeysState['status'],
): boolean => view === null || view.state !== 'up' || keyStatus !== 'unlocked';

const OWN_SCREEN: ReadonlySet<ConnectionView['state']> = new Set([
  'needs-pairing',
  'too-old',
  'too-new',
]);

export interface ShellState {
  readonly reduced: boolean;
  readonly canCompose: boolean;
}

export function useShellState(): ShellState {
  const { active, connectionOf, viewed } = useServers();
  const { pathname } = useLocation();
  const { state } = useKeys();
  const connection = active === null ? null : connectionOf(active.id).state;
  const unlocked = state.status === 'unlocked';
  const gated = state.status !== 'unlocked' && state.status !== 'idle';
  const showsOthers = viewed.length > 1 && MULTI_SERVER_PATHS.includes(pathname);
  return {
    reduced:
      connection === 'signed-out' ||
      (connection !== null && OWN_SCREEN.has(connection) && !showsOthers) ||
      (connection === 'up' && gated),
    canCompose: connection === 'up' && unlocked,
  };
}
