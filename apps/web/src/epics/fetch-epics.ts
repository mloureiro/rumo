import { listClientEpicsRoute } from '@rumo/contract';
import { bindings, open, type Keys } from '@rumo/sealing';

import { callRoute, type RequestOptions } from '../auth/api.js';
import type { ServerClient } from '../transport/client.js';

export const UNREADABLE_EPIC_LABEL = 'Unreadable epic';

export interface EpicEntry {
  readonly id: string;
  readonly projectId: string;
  readonly label: string;
  readonly name: string | null;
  readonly icon: string | null;
  readonly closed: boolean;
  readonly closedAt: string | null;
  readonly createdAt: string;
}

async function openField(
  keys: Keys,
  binding: ReturnType<typeof bindings.epicName>,
  envelope: string | null,
): Promise<string | null> {
  if (envelope === null) return null;
  try {
    return await open(keys, binding, envelope);
  } catch {
    return null;
  }
}

export async function fetchEpicEntries(
  client: ServerClient,
  keys: Keys,
  options?: RequestOptions,
): Promise<EpicEntry[]> {
  const answer = await callRoute(client, listClientEpicsRoute, {}, options);
  const entries = await Promise.all(
    answer.epics.map(async (epic): Promise<EpicEntry> => {
      const name = await openField(keys, bindings.epicName(epic.id), epic.name);
      const icon = await openField(keys, bindings.epicIcon(epic.id), epic.icon);
      return {
        id: epic.id,
        projectId: epic.projectId,
        label: name === null || name.trim() === '' ? UNREADABLE_EPIC_LABEL : name,
        name,
        icon: icon === null || icon === '' ? null : icon,
        closed: epic.closedAt !== null,
        closedAt: epic.closedAt,
        createdAt: epic.createdAt,
      };
    }),
  );
  return entries.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}
