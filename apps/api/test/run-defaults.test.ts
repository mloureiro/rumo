import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema/index.js';
import { databaseError } from './integration/support.js';
import {
  OWNER,
  call,
  envelope,
  issue,
  listen,
  seedTask,
  startBoard,
  uniqueName,
  type MachineBoard,
} from './machine-support.js';

let board: MachineBoard;
let side: string;
let token: string;
let machineName: string;

const ok = async <T extends { status: number; body: unknown }>(answer: Promise<T>): Promise<T> => {
  const reply = await answer;
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply;
};

const set = (input: Parameters<typeof call<'client.run-defaults.set'>>[2]) =>
  ok(call(board, 'client.run-defaults.set', input));

const defaults = async () => (await ok(call(board, 'client.run-defaults.get', {}))).body;

const sealed = () => ({ title: envelope(), input: envelope() });

const runOfTask = async (id: string) => {
  const [row] = await board.database.withOwner(OWNER, (tx) =>
    tx
      .select({ model: schema.task.model, effort: schema.task.effort })
      .from(schema.task)
      .where(eq(schema.task.id, id)),
  );
  return row;
};

const runOfSchedule = async (id: string) => {
  const [row] = await board.database.withOwner(OWNER, (tx) =>
    tx
      .select({
        model: schema.schedule.model,
        effort: schema.schedule.effort,
        occurrence: schema.schedule.occurrenceTaskId,
      })
      .from(schema.schedule)
      .where(eq(schema.schedule.id, id)),
  );
  return { run: { model: row!.model, effort: row!.effort }, occurrence: row!.occurrence! };
};

type Asked = Partial<{
  engine: string;
  model: string | null;
  effort: 'low' | 'max' | null;
  projectId: string;
}>;

const createTask = async (asked: Asked = {}) => {
  const id = uniqueName('task');
  await ok(call(board, 'client.tasks.create', { id, ...sealed(), ...asked }));
  return id;
};

const createRepeating = async (asked: Asked = {}) => {
  const id = uniqueName('repeat');
  await ok(
    call(board, 'client.tasks.create', { id, ...sealed(), ...asked, when: { every: 3_600_000 } }),
  );
  return id;
};

beforeAll(async () => {
  board = await startBoard();
  side = randomUUID();
  await ok(call(board, 'client.projects.create', { id: side, name: envelope(), icon: null }));
  machineName = uniqueName('box');
  token = await issue(board, machineName);
});

afterAll(async () => {
  await board.close();
});

beforeEach(async () => {
  await set({ model: null, effort: null });
  await set({ projectId: side, model: null, effort: null });
});

describe('the run default routes', () => {
  it('[api-187] a change writes only the keys it names, null clears, and only projects with a default are listed', async () => {
    const empty = { account: { model: null, effort: null }, projects: [] };
    expect(await defaults()).toEqual(empty);

    await set({ model: 'claude-opus-4[1m]', effort: 'high' });
    await set({ effort: 'max' });
    await set({ projectId: side, effort: 'low' });
    expect(await defaults()).toEqual({
      account: { model: 'claude-opus-4[1m]', effort: 'max' },
      projects: [{ projectId: side, model: null, effort: 'low' }],
    });

    await set({ model: null, effort: null });
    await set({ projectId: side, effort: null });
    expect(await defaults()).toEqual(empty);
  });

  it('[api-187] a project of another owner is not found and keeps no default', async () => {
    const theirs = randomUUID();
    await board.database.withOwner('stranger', async (tx) => {
      await tx.insert(schema.appUser).values({ username: 'stranger' });
      await tx.insert(schema.project).values({ id: theirs, isDefault: true, position: 0 });
    });
    const refused = await call(board, 'client.run-defaults.set', {
      projectId: theirs,
      model: 'opus',
    });
    expect(refused.status).toBe(404);
    expect(refused.body.error?.code).toBe('not-found');
    const [stored] = await board.database.withOwner('stranger', (tx) =>
      tx.select({ model: schema.project.defaultModel }).from(schema.project),
    );
    expect(stored?.model).toBeNull();
  });

  it('[api-187] a project change is announced and an account change is not', async () => {
    const heard = await listen(board);
    await set({ model: 'opus' });
    expect(heard).toEqual([]);
    await set({ projectId: side, model: 'sonnet' });
    expect(heard.map((message) => message.kind)).toEqual(['change']);
  });

  it('[api-187] the database holds a default model to the shape of a model name', async () => {
    await expect(
      databaseError(
        board.database.withOwner(OWNER, (tx) =>
          tx.update(schema.appUser).set({ defaultModel: '-x y' }),
        ),
      ),
    ).resolves.toMatchObject({ constraint: 'app_user_default_model_shape' });
  });
});

describe('the fill at creation', () => {
  it('[api-188] a task takes the account default, and the project default one field at a time', async () => {
    await set({ model: 'opus', effort: 'high' });
    await set({ projectId: side, model: 'sonnet' });

    expect(await runOfTask(await createTask())).toEqual({ model: 'opus', effort: 'high' });
    expect(await runOfTask(await createTask({ projectId: side }))).toEqual({
      model: 'sonnet',
      effort: 'high',
    });
    expect(await runOfTask(await createTask({ model: 'haiku' }))).toEqual({
      model: 'haiku',
      effort: 'high',
    });
  });

  it('[api-188] with no default anywhere a task has no model and no effort', async () => {
    expect(await runOfTask(await createTask())).toEqual({ model: null, effort: null });
  });

  it('[api-188] a task an agent adds takes the default', async () => {
    await set({ model: 'opus' });
    const id = uniqueName('follow');
    await ok(call(board, 'machine.add-task', { id, ...sealed(), createdBy: 'agent' }, { token }));
    expect(await runOfTask(id)).toEqual({ model: 'opus', effort: null });
  });

  it('[api-188] a schedule takes the default, from a machine or a repeating create, and so does its first occurrence', async () => {
    await set({ model: 'opus', effort: 'high' });
    await set({ projectId: side, effort: 'low' });
    const added = uniqueName('hourly');
    await ok(
      call(
        board,
        'machine.add-schedule',
        { id: added, ...sealed(), everyMs: 3_600_000, projectId: side },
        { token },
      ),
    );
    const repeating = await createRepeating();

    for (const [id, run] of [
      [added, { model: 'opus', effort: 'low' }],
      [repeating, { model: 'opus', effort: 'high' }],
    ] as const) {
      const stored = await runOfSchedule(id);
      expect(stored.run).toEqual(run);
      expect(await runOfTask(stored.occurrence)).toEqual(run);
    }
  });

  it('[api-198] a task or schedule on an engine that is not Claude Code takes no default, and a profile of Claude does', async () => {
    await set({ model: 'opus', effort: 'high' });
    const none = { model: null, effort: null };
    const taken = { model: 'opus', effort: 'high' };

    expect(await runOfTask(await createTask({ engine: 'codex' }))).toEqual(none);
    expect(await runOfTask(await createTask({ engine: 'claude:kimi' }))).toEqual(taken);
    expect(await runOfTask(await createTask({ engine: 'codex', model: 'gpt-5' }))).toEqual({
      model: 'gpt-5',
      effort: null,
    });
    const codex = await runOfSchedule(await createRepeating({ engine: 'codex' }));
    expect(codex.run).toEqual(none);
    expect(await runOfTask(codex.occurrence)).toEqual(none);
    expect((await runOfSchedule(await createRepeating({ engine: 'claude:kimi' }))).run).toEqual(
      taken,
    );
  });

  it('[api-189] an explicit null is stored as none, for a task, a schedule and its occurrence', async () => {
    await set({ model: 'opus', effort: 'high' });
    const none = { model: null, effort: null };

    expect(await runOfTask(await createTask(none))).toEqual(none);
    const stored = await runOfSchedule(await createRepeating(none));
    expect(stored.run).toEqual(none);
    expect(await runOfTask(stored.occurrence)).toEqual(none);
  });

  it('[api-189] a fork copies a parent with no model, whatever the default is', async () => {
    const parentId = uniqueName('parent');
    await seedTask(board, {
      id: parentId,
      status: 'needs-me',
      machine: machineName,
      sessionId: randomUUID(),
    });
    await set({ model: 'opus', effort: 'high' });
    const id = uniqueName('fork');
    await ok(call(board, 'client.tasks.fork', { id, parentId, ...sealed(), directoryId: null }));
    expect(await runOfTask(id)).toEqual({ model: null, effort: null });
  });

  it('[api-189] a later change of the default reaches no existing task or schedule', async () => {
    await set({ model: 'opus', effort: 'high' });
    const taskId = await createTask();
    const scheduleId = await createRepeating();
    await set({ model: 'sonnet', effort: null });

    expect(await runOfTask(taskId)).toEqual({ model: 'opus', effort: 'high' });
    expect((await runOfSchedule(scheduleId)).run).toEqual({ model: 'opus', effort: 'high' });
  });
});
