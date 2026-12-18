import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema/index.js';
import { setWaitsFor } from '../src/modules/dependencies/index.js';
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

beforeAll(async () => {
  board = await startBoard();
});

afterAll(async () => {
  await board.close();
});

const seed = async (extra: Partial<typeof schema.task.$inferInsert> = {}): Promise<string> => {
  const id = uniqueName('task');
  await seedTask(board, { id, ...extra });
  return id;
};

const waits = (id: string, blockers: string[]) =>
  board.database.withOwner(OWNER, (tx) => setWaitsFor(tx, id, blockers));

const waitsOf = async (id: string): Promise<string[]> =>
  board.database.withOwner(OWNER, async (tx) =>
    (
      await tx
        .select({ blockerId: schema.taskDependency.blockerId })
        .from(schema.taskDependency)
        .where(eq(schema.taskDependency.taskId, id))
    )
      .map((row) => row.blockerId)
      .sort(),
  );

const worker = async () => {
  const name = uniqueName('worker');
  const token = await issue(board, name);
  await giveDirectory(board, name);
  return { name, token };
};

const draft = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: envelope(),
  input: envelope(),
  ...extra,
});

const outcomeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
};

describe('a task that waits for another', () => {
  it('[api-131] a claim on a todo task is refused while a task it waits for is not done, and succeeds once that task is done', async () => {
    const { name, token } = await worker();
    const blocker = await seed();
    const blocked = await seed();
    const set = await call(board, 'client.tasks.set-waits-for', {
      id: blocked,
      waitsFor: [blocker],
    });
    expect(set.status).toBe(200);

    const early = await call(
      board,
      'machine.claim-task',
      { id: blocked, machine: name },
      { token },
    );
    expect(early.status).toBe(409);
    expect(errorCode(early)).toBe('conflict');

    expect((await call(board, 'client.tasks.done', { id: blocker })).status).toBe(200);
    const later = await call(
      board,
      'machine.claim-task',
      { id: blocked, machine: name },
      { token },
    );
    expect(later.status).toBe(200);
    expect(later.body).toMatchObject({ status: 'running' });
  });

  it('[api-132] the machine list marks a blocked todo task held until its blockers are done, and the browser list never does', async () => {
    const { token } = await worker();
    const blocker = await seed();
    const blocked = await seed();
    const parked = await seed({ status: 'backlog' });
    await waits(blocked, [blocker]);
    await waits(parked, [blocker]);

    const heldIds = async (): Promise<string[]> =>
      (await call(board, 'machine.list-tasks', {}, { token })).body.tasks
        .filter((entry) => entry.held === true)
        .map((entry) => entry.id);

    expect(await heldIds()).toContain(blocked);
    expect(await heldIds()).not.toContain(parked);
    const wire = await call(board, 'machine.get-task', { id: blocked }, { token });
    expect(wire.body).toMatchObject({ held: true });

    const browser = (await call(board, 'client.tasks.list', { withWaitsFor: 'true' })).body.tasks;
    expect(browser.some((entry) => 'held' in entry)).toBe(false);

    await call(board, 'client.tasks.done', { id: blocker });
    expect(await heldIds()).not.toContain(blocked);
  });

  it('[api-133] setting what a task waits for accepts twenty tasks and a repeated value, refuses itself, more than twenty, a cycle and an unknown task, and a replacement drops the old set', async () => {
    const a = await seed();
    const b = await seed();
    const c = await seed();
    const d = await seed();
    await waits(a, [b]);
    await waits(b, [c]);
    const atCap = await seed();
    const duplicated = await seed();
    const twenty = await Promise.all(Array.from({ length: 20 }, () => seed()));

    const cases: [string, Promise<unknown>, string][] = [
      ['exactly twenty', waits(atCap, twenty), 'ok'],
      ['twenty-one values holding twenty tasks', waits(duplicated, [...twenty, twenty[0]!]), 'ok'],
      ['itself', waits(d, [d]), 'conflict'],
      [
        'too many',
        waits(
          d,
          Array.from({ length: 21 }, () => randomUUID()),
        ),
        'conflict',
      ],
      ['a direct cycle', waits(b, [a]), 'conflict'],
      ['a cycle through a third task', waits(c, [a]), 'conflict'],
      ['an unknown blocker', waits(d, [randomUUID()]), 'not-found'],
      ['an unknown task', waits(randomUUID(), [a]), 'not-found'],
    ];
    for (const [label, work, code] of cases) expect(await outcomeOf(work), label).toBe(code);

    expect(await waitsOf(atCap)).toEqual([...twenty].sort());
    expect(await waitsOf(duplicated)).toEqual([...twenty].sort());
    expect(await waitsOf(b)).toEqual([c]);
    await waits(a, [c, d]);
    expect(await waitsOf(a)).toEqual([c, d].sort());
    await waits(a, []);
    expect(await waitsOf(a)).toEqual([]);
  });

  it('[api-133] the browser command answers the task, refuses a cycle with a conflict and an unknown task with not-found', async () => {
    const a = await seed();
    const b = await seed();
    await waits(a, [b]);
    const cycle = await call(board, 'client.tasks.set-waits-for', { id: b, waitsFor: [a] });
    expect(cycle.status).toBe(409);
    const unknown = await call(board, 'client.tasks.set-waits-for', {
      id: randomUUID(),
      waitsFor: [],
    });
    expect(errorCode(unknown)).toBe('not-found');
    const cleared = await call(board, 'client.tasks.set-waits-for', { id: a, waitsFor: [] });
    expect(cleared.body).toMatchObject({ id: a });
    expect(await waitsOf(a)).toEqual([]);
  });

  it('[api-134] deleting the task waited for frees the dependent, and a blocker closed without being done keeps it waiting', async () => {
    const { name, token } = await worker();
    const gone = await seed();
    const freed = await seed();
    await waits(freed, [gone]);
    await board.database.withOwner(OWNER, (tx) =>
      tx.delete(schema.task).where(eq(schema.task.id, gone)),
    );
    expect(await waitsOf(freed)).toEqual([]);
    const claimed = await call(
      board,
      'machine.claim-task',
      { id: freed, machine: name },
      { token },
    );
    expect(claimed.status).toBe(200);

    const abandoned = await seed({ status: 'needs-me', closed: true });
    const waiting = await seed();
    await waits(waiting, [abandoned]);
    const refused = await call(
      board,
      'machine.claim-task',
      { id: waiting, machine: name },
      { token },
    );
    expect(refused.status).toBe(409);
  });

  it('[api-135] starting anyway frees a blocked task from todo, and from backlog also moves it to todo', async () => {
    const { name, token } = await worker();
    const blocker = await seed();
    const inTodo = await seed();
    const inBacklog = await seed({ status: 'backlog' });
    await waits(inTodo, [blocker]);
    await waits(inBacklog, [blocker]);

    const fromTodo = await call(board, 'client.tasks.start-anyway', { id: inTodo });
    expect(fromTodo.status).toBe(200);
    expect(fromTodo.body).toMatchObject({ status: 'todo' });
    expect(await waitsOf(inTodo)).toEqual([]);
    const claimed = await call(
      board,
      'machine.claim-task',
      { id: inTodo, machine: name },
      { token },
    );
    expect(claimed.status).toBe(200);

    const fromBacklog = await call(board, 'client.tasks.start-anyway', { id: inBacklog });
    expect(fromBacklog.body).toMatchObject({ status: 'todo' });
    expect(await waitsOf(inBacklog)).toEqual([]);
  });

  it('[api-135] starting a blocked proposal anyway needs its prompt sealed again, and a task that is running is a conflict', async () => {
    const { name, token } = await worker();
    const blocker = await seed();
    const proposal = await seed({ status: 'backlog', proposed: true, createdBy: 'agent' });
    await waits(proposal, [blocker]);

    const bare = await call(board, 'client.tasks.start-anyway', { id: proposal });
    expect(bare.status).toBe(400);
    expect(await waitsOf(proposal)).toEqual([blocker]);

    const sealed = await call(board, 'client.tasks.start-anyway', {
      id: proposal,
      startInput: envelope(44),
    });
    expect(sealed.status).toBe(200);
    expect(sealed.body).toMatchObject({ status: 'todo', proposed: false });
    expect(await waitsOf(proposal)).toEqual([]);

    const running = await seed();
    await call(board, 'machine.claim-task', { id: running, machine: name }, { token });
    const refused = await call(board, 'client.tasks.start-anyway', { id: running });
    expect(refused.status).toBe(409);
  });

  it('[api-136] an agent proposes a task that waits for others, and the browser creates one the same way', async () => {
    const { token } = await worker();
    const first = await seed();
    const second = await seed();

    const proposed = uniqueName('proposed');
    const added = await call(
      board,
      'machine.add-task',
      draft(proposed, { createdBy: 'agent', waitsFor: [first, second] }),
      { token },
    );
    expect(added.status).toBe(200);
    expect(await waitsOf(proposed)).toEqual([first, second].sort());

    const created = uniqueName('created');
    const made = await call(board, 'client.tasks.create', draft(created, { waitsFor: [first] }));
    expect(made.status).toBe(200);
    expect(await waitsOf(created)).toEqual([first]);

    const missing = await call(
      board,
      'machine.add-task',
      draft(uniqueName('dangling'), { waitsFor: [randomUUID()] }),
      { token },
    );
    expect(errorCode(missing)).toBe('not-found');
  });

  it('[api-137] the task list and the detail carry waitsFor only when asked: unmet ids on the list, every dependency on the detail', async () => {
    const open = await seed();
    const finished = await seed({ status: 'done' });
    const blocked = await seed();
    await waits(blocked, [open, finished]);

    const plain = (await call(board, 'client.tasks.list', {})).body.tasks.find(
      (entry) => entry.id === blocked,
    );
    expect(plain).toBeDefined();
    expect('waitsFor' in plain!).toBe(false);
    const asked = (
      await call(board, 'client.tasks.list', { withWaitsFor: 'true' })
    ).body.tasks.find((entry) => entry.id === blocked);
    expect(asked?.waitsFor).toEqual([open]);

    const bare = await call(board, 'client.tasks.get', { id: blocked });
    expect('waitsFor' in bare.body).toBe(false);
    const detail = await call(board, 'client.tasks.get', { id: blocked, withWaitsFor: 'true' });
    expect(detail.body.waitsFor?.map((entry) => [entry.id, entry.status]).sort()).toEqual(
      [
        [open, 'todo'],
        [finished, 'done'],
      ].sort(),
    );
    expect(detail.body.waitsFor?.some((entry) => 'held' in entry)).toBe(false);
  });
});
