import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

import { useProjectFilter } from '../projects/project-filter.js';
import { useServers } from '../servers/index.js';
import { epicFilterStore, type EpicChoice } from '../storage/index.js';
import { useEpics } from './use-epics.js';

export interface EpicFilterValue {
  readonly epicId: string | null;
  readonly stored: EpicChoice | null;
  choose(epicId: string | null): void;
}

interface Registry {
  of(serverId: string): EpicChoice | null;
  choose(serverId: string, choice: EpicChoice | null): void;
}

const EpicFilterContext = createContext<Registry | null>(null);

export function choiceStands(
  choice: EpicChoice,
  epics: readonly { readonly id: string; readonly projectId: string }[],
  projectId: string | null,
): boolean {
  return (
    projectId !== null &&
    choice.projectId === projectId &&
    epics.some((epic) => epic.id === choice.epicId && epic.projectId === projectId)
  );
}

function useRegistry(): Registry {
  const registry = useContext(EpicFilterContext);
  if (registry === null) throw new Error('useEpicFilter needs an EpicFilterProvider');
  return registry;
}

export function useClearEpicChoices(): (serverIds: readonly string[]) => void {
  const registry = useRegistry();
  return useCallback(
    (serverIds) => {
      for (const serverId of serverIds) registry.choose(serverId, null);
    },
    [registry],
  );
}

export const useEpicFilter = (): EpicFilterValue => {
  const registry = useRegistry();
  const serverId = useServers().active?.id ?? null;
  const { projectId } = useProjectFilter();
  const epics = useEpics()?.epics;
  const stored = serverId === null ? null : registry.of(serverId);
  const epicId =
    stored !== null && epics !== undefined && choiceStands(stored, epics, projectId)
      ? stored.epicId
      : null;
  const choose = useCallback(
    (next: string | null) => {
      if (serverId === null) return;
      if (next === null) registry.choose(serverId, null);
      else if (projectId !== null) registry.choose(serverId, { projectId, epicId: next });
    },
    [registry, serverId, projectId],
  );
  return useMemo(() => ({ epicId, stored, choose }), [epicId, stored, choose]);
};

export function EpicFilterProvider(props: { readonly children: ReactNode }): ReactNode {
  const [chosen, setChosen] = useState<Readonly<Record<string, EpicChoice | null>>>({});
  const registry = useMemo<Registry>(
    () => ({
      of: (serverId) =>
        serverId in chosen ? (chosen[serverId] ?? null) : epicFilterStore(serverId).read(),
      choose: (serverId, choice) => {
        epicFilterStore(serverId).write(choice);
        setChosen((previous) => ({ ...previous, [serverId]: choice }));
      },
    }),
    [chosen],
  );
  return <EpicFilterContext.Provider value={registry}>{props.children}</EpicFilterContext.Provider>;
}
