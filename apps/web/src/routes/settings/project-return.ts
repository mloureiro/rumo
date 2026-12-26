import { useLocation, useNavigate } from 'react-router';

import { PROJECTS_BASE } from '../../projects/index.js';

interface ReturnState {
  readonly projectFocus?: { readonly server: string; readonly focus: string };
}

export function useReturnFocus(serverId: string): string | null {
  const state = useLocation().state as ReturnState | null;
  return state?.projectFocus?.server === serverId ? state.projectFocus.focus : null;
}

export function useReturnToProjects(serverId: string): (focus: string) => void {
  const navigate = useNavigate();
  return (focus) =>
    void navigate(PROJECTS_BASE, {
      replace: true,
      state: { projectFocus: { server: serverId, focus } } satisfies ReturnState,
    });
}
