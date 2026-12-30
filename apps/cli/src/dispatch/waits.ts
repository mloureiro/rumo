import {
  ackWatchStopsRoute,
  getTaskRoute,
  setWatchesRoute,
  type WireTaskListItem,
} from '@rumo/contract';

import type { OpenTask } from '../commands/tasks/open.js';
import { publishWatches } from '../watch/publish.js';
import { WAIT_WATCH_NAME } from '../watch/shapes.js';
import { WatchStore } from '../watch/store.js';
import { WAKE_MARKER, eventText, noteTask, wakeTask } from '../watch/wake.js';
import { ApiError } from '../transport/errors.js';
import { TASK_LOOKUPS_PER_TICK, WATCH_DROP_BUDGET_MS } from './limits.js';
import type { TickEnv } from './env.js';

type Dropped = 'done' | 'closed' | 'gone' | 'backlog';

function dropReason(task: OpenTask['wire']): Dropped | undefined {
  if (task.closed) return 'closed';
  if (task.status === 'done') return 'done';
  if (task.status === 'backlog') return 'backlog';
  return undefined;
}

export async function dropFinishedWatches(
  env: TickEnv,
  store: WatchStore,
  listed: readonly OpenTask[],
  budgetMs = WATCH_DROP_BUDGET_MS,
): Promise<void> {
  const shown = new Map(listed.map((task) => [task.id, task]));
  if (!env.ctx.dryRun) {
    store.pruneEmpty((id) => {
      const task = shown.get(id);
      return task !== undefined && dropReason(task.wire) === undefined;
    });
  }
  const stale = listed.filter(
    ({ wire }) =>
      dropReason(wire) !== undefined && wire.machine === env.s.machine && wire.watches !== null,
  );
  const deadline = env.now().getTime() + budgetMs;
  let lookups = 0;
  for (const id of new Set([...store.tasks(), ...stale.map((task) => task.id)])) {
    if (env.now().getTime() >= deadline) {
      env.log('WARN dropping watches stopped: the time budget of the step is spent');
      return;
    }
    let reason: Dropped | undefined;
    let wire: WireTaskListItem | undefined = shown.get(id)?.wire;
    if (wire !== undefined) reason = dropReason(wire);
    else if (lookups >= TASK_LOOKUPS_PER_TICK) continue;
    else {
      lookups += 1;
      try {
        wire = await env.s.query(getTaskRoute, { id });
        reason = dropReason(wire);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) continue;
        reason = 'gone';
      }
    }
    if (reason === undefined) continue;
    env.log(`DROP-WATCHES ${id} its task is ${reason}`);
    if (env.ctx.dryRun) continue;
    if (
      wire !== undefined &&
      wire.watches !== null &&
      wire.machine === env.s.machine &&
      env.s.supports('watches')
    ) {
      try {
        await env.s.command(setWatchesRoute, { id, watches: null });
      } catch (error) {
        env.log(
          `WARN clearing the watches of ${id} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
    }
    try {
      store.forget(id);
    } catch (error) {
      env.log(
        `WARN removing the watches of ${id} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

export async function applyWatchStops(
  env: TickEnv,
  store: WatchStore,
  tasks: readonly OpenTask[],
): Promise<void> {
  for (const task of tasks) {
    if (task.wire.machine !== env.s.machine || task.wire.watchStops.length === 0) continue;
    if (env.ctx.dryRun || !env.s.supports('watches')) continue;
    const stops = new Set(task.wire.watchStops);
    for (const def of store.list(task.id).defs) {
      if (stops.has(def.id)) store.claim(task.id, def.name, def.id)?.done();
    }
    await publishWatches(env.s, store, task.id, env.log);
    await env.s.command(ackWatchStopsRoute, { id: task.id, ids: [...stops] });
  }
}

export async function wakeDue(
  env: TickEnv,
  store: WatchStore,
  tasks: readonly OpenTask[],
): Promise<void> {
  const now = env.now().getTime();
  for (const task of tasks) {
    if (task.wire.status !== 'waiting' || task.wire.machine !== env.s.machine) continue;
    const [first, ...later] = store.events(task.id);
    const { defs } = store.list(task.id);
    const due = task.wire.wakeAt === null || Date.parse(task.wire.wakeAt) <= now;
    const waitWatch = defs.find((def) => def.name === WAIT_WATCH_NAME);
    let why: string | undefined;
    if (first !== undefined) why = eventText(first);
    else if (task.wire.waitCheck && waitWatch === undefined && defs.length === 0) {
      why = `${WAKE_MARKER} its check is no longer stored on ${env.s.machine}, so nothing could end it. Find out yourself whether what you waited for is done.`;
    } else if (due) {
      why = task.wire.waitCheck
        ? `${WAKE_MARKER} the check did not pass before its timeout.`
        : `${WAKE_MARKER} its time ran out.`;
    }
    if (why === undefined) continue;
    env.log(`WAKE ${task.id} ${why.split('\n')[0]}`);
    if (env.ctx.dryRun) continue;
    if (await wakeTask(env.s, task.id, why, first?.id)) {
      if (first !== undefined) store.removeEvents(task.id, [first.id]);
      if (waitWatch !== undefined) store.claim(task.id, WAIT_WATCH_NAME, waitWatch.id)?.done();
      try {
        for (const event of later) {
          await noteTask(env.s, task.id, eventText(event), event.id);
          store.removeEvents(task.id, [event.id]);
        }
      } finally {
        await publishWatches(env.s, store, task.id, env.log);
      }
    }
  }
}
