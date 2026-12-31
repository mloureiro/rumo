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
  if (!ctx.dryRun) {
    const cutoff = env.now().getTime() - TASK_FILES_KEEP_MS;
    for (const task of outbox.expire(cutoff, (id) => workerAlive(env, id)))
      log(`DROP-KEPT ${task}`);
  }
  const watches = new WatchStore(ctx.dirs.state);
  const deadline = env.now().getTime() + OUTBOX_BUDGET_MS;
  for (const task of outbox.tasks()) {
    if (workerAlive(env, task)) continue;
    const kept = outbox.list(task).length;
    if (ctx.dryRun) {
      log(`DRY deliver ${task} ${kept}`);
      continue;
    }
    if (env.now().getTime() >= deadline) return;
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
    if (failure instanceof TransportError) return;
  }
}
