import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

import type { UnlockedKey } from '../src/fixtures/keys.js';
import type { BoardUser } from '../src/fixtures/users.js';
import { createWorkerTask, type Worker, type WorkerTask } from '../src/steps/worker.js';

const FINISHED_TASKS = 60;
const FINISHED_WITH_A_WATCH = 5;
const MOVING_TASKS = 8;

export interface LivedBoard {
  readonly moving: readonly WorkerTask[];
  readonly renamed: WorkerTask;
  watchFilesLeft(): number;
}

export async function seedLivedBoard(
  user: BoardUser,
  key: UnlockedKey,
  worker: Worker,
): Promise<LivedBoard> {
  const place = { machine: worker.name, directoryId: worker.directoryId };
  const stateDir = (kind: string, task: string): string =>
    worker.machine.tmp.path('cli', 'state', kind, task);
  const watchFiles: string[] = [];
  for (let index = 0; index < FINISHED_TASKS; index += 1) {
    const task = await createWorkerTask(user, key, {
      prompt: `finished ${index}`,
      place,
      when: 'hold',
    });
    for (const kind of ['watches', 'watch-events']) {
      mkdirSync(stateDir(kind, task.id), { recursive: true });
    }
    if (index < FINISHED_WITH_A_WATCH) {
      const file = `${stateDir('watches', task.id)}/timer.json`;
      writeFileSync(file, `${JSON.stringify(timerWatch(task.id, index))}\n`);
      watchFiles.push(file);
    }
    await user.ok('client.tasks.done', { id: task.id });
  }
  const moving: WorkerTask[] = [];
  for (let index = 0; index < MOVING_TASKS; index += 1) {
    moving.push(
      await createWorkerTask(user, key, {
        prompt: `moving ${index}`,
        title: `moving card ${index}`,
        place,
        when: 'hold',
      }),
    );
  }
  const renamed = await createWorkerTask(user, key, { prompt: 'renamed', when: 'backlog' });
  return { moving, renamed, watchFilesLeft: () => watchFiles.filter(existsSync).length };
}

function timerWatch(task: string, index: number): Record<string, unknown> {
  return {
    id: `${index}`.padStart(16, '0'),
    name: 'timer',
    task,
    createdAt: new Date().toISOString(),
    deadline: new Date(Date.now() + 3_600_000).toISOString(),
    everyMs: 0,
    source: { kind: 'timer' },
  };
}
