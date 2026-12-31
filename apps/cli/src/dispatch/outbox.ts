import { TransportError } from '../transport/request.js';
import { WatchStore } from '../watch/store.js';
import { deliverKept } from '../worker/deliver.js';
import { createOutbox } from '../worker/outbox.js';
import type { TickEnv } from './env.js';
import { OUTBOX_BUDGET_MS, TASK_FILES_KEEP_MS } from './limits.js';
import { workerAlive } from './sweep.js';

export async function deliverOutboxes(env: TickEnv): Promise<void> {
  const { ctx, s, log } = env;
  const outbox = createOutbox(ctx.dirs.state);
  const watches = new WatchStore(ctx.dirs.state);
  const cutoff = env.now().getTime() - TASK_FILES_KEEP_MS;
  const deadline = env.now().getTime() + OUTBOX_BUDGET_MS;
  let sending = true;
  for (const task of outbox.tasks()) {
    if (workerAlive(env, task)) continue;
    try {
      if (!ctx.dryRun && outbox.expire(task, cutoff)) log(`DROP-KEPT ${task}`);
      const kept = sending ? outbox.list(task).length : 0;
      if (kept === 0) continue;
      if (ctx.dryRun) {
        log(`DRY deliver ${task} ${kept}`);
        continue;
      }
      if (env.now().getTime() >= deadline) {
        sending = false;
        continue;
      }
      const { left, failure } = await deliverKept(
        {
          session: s,
          outbox,
          watches,
          now: () => env.now().getTime(),
          log: (line) => log(`${line} (${task})`),
        },
        task,
      );
      if (left < kept) log(`DELIVERED ${task} ${kept - left}`);
      if (failure instanceof TransportError) sending = false;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      log(`WARN the kept messages of ${task} were not handled: ${why}`);
    }
  }
}
