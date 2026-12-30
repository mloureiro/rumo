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

import { CREATE_TIMEOUT_MS } from '../auth/api.js';
import { useServers } from '../servers/index.js';
import { withDeadline } from '../transport/deadline.js';
import { usePage } from '../pages/use-page.js';
import {
  EPICS_FEATURE,
  EPICS_WITHOUT_TASK_FEATURE,
  boardKey,
  referencePoll,
} from '../tasks/task-list.js';
import { fetchEpicEntries, type EpicEntry } from './fetch-epics.js';

export type NewEpic = { id: string; name: string; icon: string | null } & (
  { taskId: string; projectId?: never } | { projectId: string; taskId?: never }
);

export interface EpicChanges {
  readonly name?: string;
  readonly icon?: string | null;
}

export interface EpicActions {
  create(input: NewEpic): Promise<void>;
  update(id: string, changes: EpicChanges): Promise<void>;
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
  readonly canCreate: boolean;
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
    refetchInterval: referencePoll,
    queryFn: async ({ signal }): Promise<EpicEntry[]> => {
      const client = active === null ? null : clientOf(active.id);
      if (client === null || page === null) return [];
      return fetchEpicEntries(client, page.keys, page.features, { signal });
    },
  });
  if (page === null || !offered) return null;
  const { keys } = page;
  const changed = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: boardKey(page.serverId, keys.keyId) });
  };
  const actions: EpicActions = {
    create: async ({ id, name, icon, ...source }) => {
      const request = {
        id,
        ...source,
        name: await seal(keys, bindings.epicName(id), name),
        icon: icon === null ? null : await seal(keys, bindings.epicIcon(id), icon),
      };
      try {
        await withDeadline(CREATE_TIMEOUT_MS, undefined, (signal) =>
          page.call(createClientEpicRoute, request, { signal }),
        );
        // New task drops a picked epic that the list does not hold.
        await list.refetch();
      } finally {
        void changed();
      }
    },
    update: async (id, { name, icon }) => {
      await page.call(updateClientEpicRoute, {
        id,
        ...(name === undefined ? {} : { name: await seal(keys, bindings.epicName(id), name) }),
        ...(icon === undefined
          ? {}
          : { icon: icon === null ? null : await seal(keys, bindings.epicIcon(id), icon) }),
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
    canCreate: page.features.includes(EPICS_WITHOUT_TASK_FEATURE),
    retry: () => void list.refetch(),
    actions,
  };
}
