import type { QueryClient, QueryFilters } from '@tanstack/react-query';

import type { ServerClient } from '../transport/client.js';
import { joinEventStream } from './event-stream.js';
import { createReloader, type Reloader, type Rest } from './reloader.js';
import { boardKey, tasksKey } from './task-list.js';

export const RELOAD_GAP_MS = 1_000;
export const REFERENCE_GAP_MS = 15_000;
export const MACHINES_GAP_MS = 5_000;
const MAX_WAITS = 3;

const OTHER_TASK_READS: readonly (readonly string[])[] = [
  ['page', 'closed'],
  ['task'],
  ['runs'],
  ['transcript'],
  ['context'],
  ['page', 'needs-me'],
];

const MACHINES_READ = ['page', 'machine-presence'] as const;

export interface LiveReload {
  changed(): void;
  stop(): void;
}

export function createLiveReload(
  queryClient: QueryClient,
  serverId: string,
  keyId: string,
): LiveReload {
  const board = boardKey(serverId, keyId);
  const listKey = tasksKey(serverId, keyId);
  let stopped = false;

  const read = async (filters: QueryFilters, rest: Rest): Promise<void> => {
    const inFlight = () =>
      queryClient.getQueryCache().findAll({ ...filters, fetchStatus: 'fetching' });
    // A read that started before the change can carry the old state, and would be handed back.
    for (let waits = 0; waits < MAX_WAITS && inFlight().length > 0; waits += 1) {
      await Promise.allSettled(inFlight().map((query) => query.promise));
      // Read again in the same tick, and a failed read's error is gone before any screen showed it.
      await rest(RELOAD_GAP_MS);
    }
    if (stopped) return;
    // Reads can overlap every wait: the last one is then cancelled, as it can predate a change.
    await queryClient.invalidateQueries(filters, { cancelRefetch: inFlight().length > 0 });
  };

  const readsOnChange = (key: readonly unknown[]): boolean =>
    [listKey.slice(board.length), MACHINES_READ, ...OTHER_TASK_READS].some((parts) =>
      parts.every((part, index) => key[board.length + index] === part),
    );
  const others = createReloader({
    read: (rest) =>
      read({ queryKey: board, predicate: (query) => !readsOnChange(query.queryKey) }, rest),
    gapMs: REFERENCE_GAP_MS,
  });

  const listState = () => queryClient.getQueryState(listKey);
  const readList = async (rest: Rest): Promise<void> => {
    const before = listState()?.data;
    const successes = listState()?.dataUpdateCount ?? 0;
    await read({ queryKey: listKey }, rest);
    const after = listState();
    // The library keeps the old object for equal content: an identical list means the change was elsewhere.
    const identical = after?.data === before && (after?.dataUpdateCount ?? 0) > successes;
    if (identical && after?.error === null) others.request();
  };

  const reloaders: readonly Reloader[] = [
    createReloader({ read: readList, gapMs: RELOAD_GAP_MS }),
    createReloader({
      read: (rest) => read({ queryKey: [...board, ...MACHINES_READ] }, rest),
      gapMs: MACHINES_GAP_MS,
    }),
    ...OTHER_TASK_READS.map((parts) =>
      createReloader({
        read: (rest) => read({ queryKey: [...board, ...parts] }, rest),
        gapMs: RELOAD_GAP_MS,
      }),
    ),
  ];

  return {
    changed: () => reloaders.forEach((reloader) => reloader.request()),
    stop: () => {
      stopped = true;
      [...reloaders, others].forEach((reloader) => reloader.stop());
    },
  };
}

interface Shared {
  owners: number;
  readonly leave: () => void;
}

const shared = new WeakMap<QueryClient, Map<string, Shared>>();

// Owners share one live reload: with one each, their gaps drift apart and one change is read twice.
export function joinLiveReload(
  queryClient: QueryClient,
  serverId: string,
  keyId: string,
  client: ServerClient,
): () => void {
  const running = shared.get(queryClient) ?? new Map<string, Shared>();
  shared.set(queryClient, running);
  const id = JSON.stringify([serverId, keyId]);
  const start = (): Shared => {
    const live = createLiveReload(queryClient, serverId, keyId);
    const leaveStream = joinEventStream(serverId, client, {
      changed: () => live.changed(),
      state: () => undefined,
    });
    return {
      owners: 0,
      leave: () => {
        leaveStream();
        live.stop();
        running.delete(id);
      },
    };
  };
  const joined = running.get(id) ?? start();
  running.set(id, joined);
  joined.owners += 1;
  return () => {
    joined.owners -= 1;
    if (joined.owners === 0) joined.leave();
  };
}
