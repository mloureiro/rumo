import { notifyManager, useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { useMatch } from 'react-router';

import { useKeys } from '../keys/index.js';
import { useServers } from '../servers/index.js';
import { taskKey } from '../tasks/task-list.js';
import { TASK_ROUTE } from '../tasks/task-origin.js';

export interface TaskScope {
  readonly projectId: string;
  readonly epicId: string | null;
}

interface LoadedTask {
  readonly task: { readonly projectId: string };
  readonly epicId: string | null;
}

export function useTaskScope(): TaskScope | null {
  const id = useMatch(TASK_ROUTE)?.params.id ?? '';
  const { state } = useKeys();
  const serverId = useServers().active?.id ?? '';
  const keyId = state.status === 'unlocked' ? state.keys.keyId : '';
  const queryClient = useQueryClient();
  const subscribe = useCallback(
    (changed: () => void) =>
      queryClient.getQueryCache().subscribe(notifyManager.batchCalls(changed)),
    [queryClient],
  );
  const view = useSyncExternalStore(subscribe, () =>
    queryClient.getQueryData<LoadedTask>(taskKey(serverId, keyId, id)),
  );
  return view === undefined ? null : { projectId: view.task.projectId, epicId: view.epicId };
}
