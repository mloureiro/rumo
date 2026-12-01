import { useKeys } from '../keys/index.js';
import { useServers } from '../servers/index.js';

export interface ShellState {
  readonly reduced: boolean;
  readonly canCompose: boolean;
}

export function useShellState(): ShellState {
  const { active, connectionOf } = useServers();
  const { state } = useKeys();
  const connection = active === null ? null : connectionOf(active.id).state;
  const unlocked = state.status === 'unlocked';
  const gated = state.status !== 'unlocked' && state.status !== 'idle';
  return {
    reduced: connection === 'signed-out' || (connection === 'up' && gated),
    canCompose: connection === 'up' && unlocked,
  };
}
