import {
  closeClientEpicRoute,
  createClientEpicRoute,
  deleteClientEpicRoute,
  reopenClientEpicRoute,
  setEpicClientTaskRoute,
  updateClientEpicRoute,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useServers } from '../servers/index.js';
import { usePage } from '../pages/use-page.js';
import { EPICS_FEATURE, boardKey } from '../routes/board/board-data.js';
import { fetchEpicEntries, type EpicEntry } from './fetch-epics.js';

export interface EpicActions {
  create(input: { id: string; taskId: string; name: string; icon: string | null }): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  setIcon(id: string, icon: string | null): Promise<void>;
  close(id: string): Promise<void>;
  reopen(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  setTaskEpic(taskId: string, epicId: string | null): Promise<void>;
}

export interface EpicsData {
  readonly serverId: string;
  readonly epics: readonly EpicEntry[] | undefined;
  readonly failed: boolean;
  readonly fetching: boolean;
  retry(): void;
  readonly actions: EpicActions;
}

export function useEpics(): EpicsData | null {
  const page = usePage();
  const { active, clientOf } = useServers();
  const queryClient = useQueryClient();
  const offered = page?.features.includes(EPICS_FEATURE) === true;
  const list = useQuery({
    queryKey: [...(page?.base ?? []), 'epic-list'],
    enabled: page !== null && offered,
    queryFn: async (): Promise<EpicEntry[]> => {
      const client = active === null ? null : clientOf(active.id);
      if (client === null || page === null) return [];
      return fetchEpicEntries(client, page.keys);
    },
  });
  if (page === null || !offered) return null;
  const { keys } = page;
  const changed = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: boardKey(page.serverId, keys.keyId) });
  };
  const actions: EpicActions = {
    create: async ({ id, taskId, name, icon }) => {
      await page.call(createClientEpicRoute, {
        id,
        taskId,
        name: await seal(keys, bindings.epicName(id), name),
        icon: icon === null ? null : await seal(keys, bindings.epicIcon(id), icon),
      });
      await list.refetch();
      await changed();
    },
    rename: async (id, name) => {
      await page.call(updateClientEpicRoute, {
        id,
        name: await seal(keys, bindings.epicName(id), name),
      });
      await changed();
    },
    setIcon: async (id, icon) => {
      await page.call(updateClientEpicRoute, {
        id,
        icon: icon === null ? null : await seal(keys, bindings.epicIcon(id), icon),
      });
      await changed();
    },
    close: async (id) => {
      await page.call(closeClientEpicRoute, { id });
      await changed();
    },
    reopen: async (id) => {
      await page.call(reopenClientEpicRoute, { id });
      await changed();
    },
    remove: async (id) => {
      await page.call(deleteClientEpicRoute, { id });
      await changed();
    },
    setTaskEpic: async (taskId, epicId) => {
      await page.call(setEpicClientTaskRoute, { id: taskId, epicId });
      await changed();
    },
  };
  return {
    serverId: page.serverId,
    epics: list.data,
    failed: list.isError,
    fetching: list.isFetching,
    retry: () => void list.refetch(),
    actions,
  };
}
