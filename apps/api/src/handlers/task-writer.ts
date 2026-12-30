import type { ServerServices } from '../context.js';
import type { ScopedDatabase } from '../modules/database/index.js';
import { announceChange, announceTaskChange, type EventBus } from '../modules/events/index.js';

type Announce = (events: EventBus, owner: string) => Promise<void>;

export const reportedWriter =
  ({ database, events }: ServerServices) =>
  async (
    owner: string,
    announce: Announce,
    work: (tx: ScopedDatabase) => Promise<boolean>,
  ): Promise<Record<string, never>> => {
    if (await database.withOwner(owner, work)) await announce(events, owner);
    return {};
  };

const projectIdOf = (result: unknown): string | undefined => {
  if (typeof result !== 'object' || result === null) return undefined;
  const { projectId, task } = result as { projectId?: unknown; task?: unknown };
  if (typeof projectId === 'string') return projectId;
  return task === undefined ? undefined : projectIdOf(task);
};

export const taskWriter =
  ({ database, events }: ServerServices) =>
  async <T>(
    owner: string,
    work: (tx: ScopedDatabase, touched: Set<string>, unchanged: () => void) => Promise<T>,
  ): Promise<T> => {
    const touched = new Set<string>();
    let changed = true;
    const result = await database.withOwner(owner, (tx) =>
      work(tx, touched, () => {
        changed = false;
      }),
    );
    if (!changed) return result;
    const own = projectIdOf(result);
    await announceTaskChange(events, owner, own);
    for (const projectId of touched)
      if (projectId !== own) await announceChange(events, owner, projectId);
    return result;
  };
