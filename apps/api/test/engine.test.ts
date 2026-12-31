import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema/index.js';
import { databaseError } from './integration/support.js';
import {
  OWNER,
  call,
  envelope,
  errorCode,
  giveDirectory,
  issue,
  seedTask,
  startBoard,
  uniqueName,
  type MachineBoard,
} from './machine-support.js';

let board: MachineBoard;
let machineName: string;
let token: string;

const sealed = () => ({ title: envelope(), input: envelope() });

const ok = async <T extends { status: number; body: unknown }>(answer: Promise<T>): Promise<T> => {
  const reply = await answer;
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply;
};

const storedTask = async (id: string) => {
  const [row] = await board.database.withOwner(OWNER, (tx) =>
    tx.select().from(schema.task).where(eq(schema.task.id, id)),
  );
  return row!;
};

const storedSchedule = async (id: string) => {
  const [row] = await board.database.withOwner(OWNER, (tx) =>
    tx.select().from(schema.schedule).where(eq(schema.schedule.id, id)),
  );
  return row!;
};

const addSchedule = async (engine: string | undefined) => {
  const id = uniqueName('schedule');
  await ok(
    call(
      board,
      'machine.add-schedule',
      { id, ...sealed(), everyMs: 3_600_000, ...(engine === undefined ? {} : { engine }) },
      { token },
    ),
  );
  return id;
};

beforeAll(async () => {
  board = await startBoard();
  machineName = uniqueName('box');
  token = await issue(board, machineName);
  await giveDirectory(board, machineName);
});

afterAll(async () => {
  await board.close();
});

describe('the claim gate', () => {
  const CLAIMS = [undefined, ['claude'], ['claude', 'codex'], ['claude:kimi']] as const;
  const TAKEN: readonly [string | null, readonly boolean[]][] = [
    [null, [true, true, true, false]],
    ['claude', [true, true, true, false]],
    ['codex', [false, false, true, false]],
    ['claude:kimi', [false, false, false, true]],
  ];

  it.each(TAKEN)(
    '[api-191] a task on %s is taken or refused by each claim list, and answers its engine only to a claim that listed engines',
    async (engine, taken) => {
      for (const [at, engines] of CLAIMS.entries()) {
        const id = uniqueName('gate');
        await seedTask(board, { id, engine });
        const reply = await call(
          board,
          'machine.claim-task',
          { id, machine: machineName, ...(engines === undefined ? {} : { engines: [...engines] }) },
          { token },
        );
        if (taken[at]) {
          expect(reply.status).toBe(200);
          expect(reply.body).toMatchObject({ status: 'running' });
          expect('engine' in reply.body).toBe(engines !== undefined);
          if (engines !== undefined) expect(reply.body.engine).toBe(engine);
        } else {
          expect(reply.status).toBe(409);
          expect(errorCode(reply)).toBe('conflict');
          expect((await storedTask(id)).status).toBe('todo');
        }
      }
    },
  );

  it('[api-191] a task waiting on its engine is taken once the machine reports it', async () => {
    const id = uniqueName('waits');
    await seedTask(board, { id, engine: 'codex' });
    const refused = await call(
      board,
      'machine.claim-task',
      { id, machine: machineName, engines: ['claude'] },
      { token },
    );
    expect(refused.status).toBe(409);
    await ok(
      call(
        board,
        'machine.claim-task',
        { id, machine: machineName, engines: ['claude', 'codex'] },
        { token },
      ),
    );
    expect((await storedTask(id)).status).toBe('running');
  });
});

describe('the opt-in reads', () => {
  let taskId: string;
  let childId: string;
  let scheduleId: string;

  beforeAll(async () => {
    taskId = uniqueName('codex-task');
    childId = uniqueName('codex-child');
    await seedTask(board, { id: taskId, engine: 'codex' });
    await seedTask(board, { id: childId, engine: 'codex', parentId: taskId });
    scheduleId = await addSchedule('codex');
  });

  const engineIn = (rows: { id: string }[], id: string) =>
    (rows.find((row) => row.id === id) ?? {}) as { engine?: string | null };

  it('[api-192] machine list-tasks, get-task and list-schedules carry the engine only with withEngine', async () => {
    const plain = (await ok(call(board, 'machine.list-tasks', {}, { token }))).body.tasks;
    const asked = (await ok(call(board, 'machine.list-tasks', { withEngine: true }, { token })))
      .body.tasks;
    expect('engine' in engineIn(plain, taskId)).toBe(false);
    expect(engineIn(asked, taskId).engine).toBe('codex');

    const one = (await ok(call(board, 'machine.get-task', { id: taskId }, { token }))).body;
    const oneAsked = (
      await ok(call(board, 'machine.get-task', { id: taskId, withEngine: true }, { token }))
    ).body;
    expect('engine' in one).toBe(false);
    expect(oneAsked.engine).toBe('codex');

    const schedules = (await ok(call(board, 'machine.list-schedules', {}, { token }))).body
      .schedules;
    const schedulesAsked = (
      await ok(call(board, 'machine.list-schedules', { withEngine: true }, { token }))
    ).body.schedules;
    expect('engine' in engineIn(schedules, scheduleId)).toBe(false);
    expect(engineIn(schedulesAsked, scheduleId).engine).toBe('codex');
  });

  it('[api-192] client tasks/list, tasks/get and schedules/list carry the engine only with withEngine', async () => {
    const plain = (await ok(call(board, 'client.tasks.list', {}))).body.tasks;
    const asked = (await ok(call(board, 'client.tasks.list', { withEngine: 'true' }))).body.tasks;
    expect('engine' in engineIn(plain, taskId)).toBe(false);
    expect(engineIn(asked, taskId).engine).toBe('codex');

    const detail = (await ok(call(board, 'client.tasks.get', { id: taskId }))).body;
    const detailAsked = (
      await ok(call(board, 'client.tasks.get', { id: taskId, withEngine: 'true' }))
    ).body;
    expect('engine' in detail.task).toBe(false);
    expect(detail.followUps.some((entry) => 'engine' in entry)).toBe(false);
    expect(detailAsked.task.engine).toBe('codex');
    expect(detailAsked.followUps.find((entry) => entry.id === childId)?.engine).toBe('codex');

    const child = (await ok(call(board, 'client.tasks.get', { id: childId, withEngine: 'true' })))
      .body;
    expect(child.parent?.engine).toBe('codex');

    const waiterId = uniqueName('waiter');
    await seedTask(board, { id: waiterId });
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.taskDependency).values({ taskId: waiterId, blockerId: taskId }),
    );
    const waiting = (
      await ok(call(board, 'client.tasks.get', { id: waiterId, withWaitsFor: 'true' }))
    ).body;
    const waitingAsked = (
      await ok(
        call(board, 'client.tasks.get', {
          id: waiterId,
          withWaitsFor: 'true',
          withEngine: 'true',
        }),
      )
    ).body;
    expect(waiting.waitsFor?.[0]?.id).toBe(taskId);
    expect('engine' in waiting.waitsFor![0]!).toBe(false);
    expect(waitingAsked.waitsFor?.[0]?.engine).toBe('codex');

    const schedules = (await ok(call(board, 'client.schedules.list', {}))).body.schedules;
    const schedulesAsked = (await ok(call(board, 'client.schedules.list', { withEngine: 'true' })))
      .body.schedules;
    expect('engine' in engineIn(schedules, scheduleId)).toBe(false);
    expect(engineIn(schedulesAsked, scheduleId).engine).toBe('codex');
  });

  it('[api-193] the answers of create, configure, move and schedule update never carry the engine, and a change without engine keeps it', async () => {
    const created = (
      await ok(
        call(board, 'client.tasks.create', {
          id: uniqueName('made'),
          ...sealed(),
          engine: 'codex',
        }),
      )
    ).body.task;
    expect('engine' in created!).toBe(false);
    expect((await storedTask(created!.id)).engine).toBe('codex');

    const configured = (
      await ok(call(board, 'client.tasks.configure', { id: taskId, priority: 'high' }))
    ).body;
    expect('engine' in configured).toBe(false);
    const moved = (await ok(call(board, 'client.tasks.move', { id: taskId, status: 'backlog' })))
      .body;
    expect('engine' in moved).toBe(false);
    expect((await storedTask(taskId)).engine).toBe('codex');

    const updated = (
      await ok(
        call(board, 'client.schedules.update', {
          id: scheduleId,
          ...sealed(),
          place: null,
          priority: 'normal',
          model: null,
          autoDone: false,
          repeat: { everyMs: 7_200_000 },
          runsLeft: null,
          until: null,
          maxConcurrent: null,
        }),
      )
    ).body;
    expect('engine' in updated.schedule).toBe(false);
    const stored = await storedSchedule(scheduleId);
    expect(stored.engine).toBe('codex');
    expect((await storedTask(stored.occurrenceTaskId!)).engine).toBe('codex');
  });

  it('[api-193] a schedule update that names an engine writes it to the schedule and its pending occurrence', async () => {
    const id = await addSchedule('codex');
    for (const engine of ['claude:kimi', null]) {
      await ok(
        call(board, 'client.schedules.update', {
          id,
          ...sealed(),
          place: null,
          priority: 'normal',
          model: null,
          autoDone: false,
          repeat: { everyMs: 3_600_000 },
          runsLeft: null,
          until: null,
          maxConcurrent: null,
          engine,
        }),
      );
      const stored = await storedSchedule(id);
      expect(stored.engine).toBe(engine);
      expect((await storedTask(stored.occurrenceTaskId!)).engine).toBe(engine);
    }
  });
});

describe('the engine of a new task and schedule', () => {
  it('[api-194] a fork takes the engine of its parent', async () => {
    for (const engine of ['codex', null]) {
      const parentId = uniqueName('parent');
      await seedTask(board, {
        id: parentId,
        engine,
        status: 'needs-me',
        machine: machineName,
        sessionId: randomUUID(),
      });
      const id = uniqueName('fork');
      await ok(call(board, 'client.tasks.fork', { id, parentId, ...sealed(), directoryId: null }));
      expect((await storedTask(id)).engine).toBe(engine);
    }
  });

  it('[api-194] an agent follow-up takes the engine of its parent unless it names one, and a task of the user does not', async () => {
    const parentId = uniqueName('parent');
    await seedTask(board, { id: parentId, engine: 'codex' });
    const add = async (extra: Record<string, unknown>) => {
      const id = uniqueName('child');
      await ok(call(board, 'machine.add-task', { id, ...sealed(), parentId, ...extra }, { token }));
      return (await storedTask(id)).engine;
    };
    expect(await add({ createdBy: 'agent' })).toBe('codex');
    expect(await add({ createdBy: 'agent', engine: 'claude' })).toBe('claude');
    expect(await add({})).toBeNull();
  });

  it('[api-194] a schedule stores its engine and its occurrence copies it, from a machine or a repeating create', async () => {
    const added = await addSchedule('codex');
    const repeating = uniqueName('repeat');
    await ok(
      call(board, 'client.tasks.create', {
        id: repeating,
        ...sealed(),
        engine: 'codex',
        when: { every: 3_600_000 },
      }),
    );
    const bare = await addSchedule(undefined);
    for (const [id, engine] of [
      [added, 'codex'],
      [repeating, 'codex'],
      [bare, null],
    ] as const) {
      const stored = await storedSchedule(id);
      expect(stored.engine).toBe(engine);
      expect((await storedTask(stored.occurrenceTaskId!)).engine).toBe(engine);
    }
  });

  it('[api-195] the database holds an engine to the shape of an engine name', async () => {
    for (const table of [schema.task, schema.schedule]) {
      await expect(
        databaseError(
          board.database.withOwner(OWNER, (tx) =>
            tx.update(table).set({ engine: 'Not An Engine' }),
          ),
        ),
      ).resolves.toMatchObject({
        constraint: table === schema.task ? 'task_engine_shape' : 'schedule_engine_shape',
      });
    }
  });
});

describe('changing the engine of a task', () => {
  const withSession = async (engine: string | null, status: 'needs-me' | 'running' | 'waiting') => {
    const id = uniqueName('session');
    await seedTask(board, {
      id,
      engine,
      status,
      machine: machineName,
      sessionId: randomUUID(),
      next: 'resume',
    });
    return id;
  };

  it('[api-196] another engine drops the session and starts the next run fresh', async () => {
    for (const from of [null, 'claude', 'claude:kimi']) {
      const id = await withSession(from, 'needs-me');
      await ok(call(board, 'client.tasks.configure', { id, engine: 'codex' }));
      expect(await storedTask(id)).toMatchObject({
        engine: 'codex',
        sessionId: null,
        next: 'fresh',
      });
    }
  });

  it('[api-196] null and claude are one engine, so changing between them keeps the session', async () => {
    const id = await withSession(null, 'needs-me');
    await ok(call(board, 'client.tasks.configure', { id, engine: 'claude' }));
    const stored = await storedTask(id);
    expect(stored.engine).toBe('claude');
    expect(stored.sessionId).not.toBeNull();
    expect(stored.next).toBe('resume');
  });

  it('[api-196] the engine of a running or waiting task is a conflict and changes nothing', async () => {
    for (const status of ['running', 'waiting'] as const) {
      const id = await withSession('codex', status);
      const refused = await call(board, 'client.tasks.configure', { id, engine: 'claude' });
      expect(refused.status).toBe(409);
      expect(await storedTask(id)).toMatchObject({ engine: 'codex', next: 'resume' });
    }
  });

  it('[api-199] a fork refuses another engine and changes nothing, with or without a session of its own', async () => {
    const parentId = await withSession(null, 'needs-me');
    const id = uniqueName('fork');
    await ok(call(board, 'client.tasks.fork', { id, parentId, ...sealed(), directoryId: null }));
    const ran = await withSession(null, 'needs-me');
    await board.database.withOwner(OWNER, (tx) =>
      tx.update(schema.task).set({ forkOf: parentId }).where(eq(schema.task.id, ran)),
    );
    const before = await storedTask(ran);
    for (const fork of [id, ran]) {
      for (const [route, options] of [
        ['client.tasks.configure', {}],
        ['machine.configure-task', { token }],
      ] as const) {
        const refused = await call(board, route, { id: fork, engine: 'codex' }, options);
        expect(refused.status).toBe(409);
        expect(errorCode(refused)).toBe('conflict');
      }
    }
    expect(await storedTask(id)).toMatchObject({ engine: null, forkOf: parentId });
    expect(await storedTask(ran)).toMatchObject({
      engine: null,
      forkOf: parentId,
      sessionId: before.sessionId,
      next: 'resume',
    });
    await ok(call(board, 'client.tasks.configure', { id, engine: 'claude' }));
  });

  it('[api-196] a machine configures the engine of a task as the user does', async () => {
    const id = await withSession(null, 'needs-me');
    await ok(call(board, 'machine.configure-task', { id, engine: 'codex' }, { token }));
    expect(await storedTask(id)).toMatchObject({ engine: 'codex', sessionId: null });
  });
});
