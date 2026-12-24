import { useKeys } from '../keys/index.js';
import { useServers, type ServerEntry } from '../servers/index.js';
import { settingsBlocked } from './shell-state.js';

export interface Account {
  readonly signedInTo: ServerEntry | null;
  readonly unlocked: boolean;
  readonly blocked: boolean;
}

export function useAccount(): Account {
  const { active, connectionOf } = useServers();
  const { state } = useKeys();
  const view = active === null ? null : connectionOf(active.id);
  return {
    signedInTo: view?.state === 'up' && view.server.session === 'valid' ? active : null,
    unlocked: state.status === 'unlocked',
    blocked: settingsBlocked(view, state.status),
  };
}
