import { createContext, useContext } from 'react';

import { useShellState } from './shell-state.js';

const GateHead = createContext(false);

export const GateHeadProvider = GateHead.Provider;

export function useServersInHead(): boolean {
  const inHead = useContext(GateHead);
  const { reduced } = useShellState();
  return inHead || reduced;
}
