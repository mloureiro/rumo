import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema/index.js';
import {
  OWNER,
  call,
  envelope,
  errorCode,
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

const makeProject = async (): Promise<string> => {
  const id = randomUUID();
  await board.database.withOwner(OWNER, (tx) =>
    tx.insert(schema.project).values({ id, position: 5 }),
  );
  return id;
};

const makeEpic = async (projectId?: string, closed = false): Promise<string> => {
  const id = randomUUID();
  await board.database.withOwner(OWNER, (tx) =>
    tx.insert(schema.epic).values({
      id,
      projectId: projectId ?? board.projectId,
      name: envelope(),
      closedAt: closed ? new Date() : null,
    }),
  );
  return id;
};

const epicOf = async (taskId: string): Promise<string | null | undefined> =>
  board.database.withOwner(OWNER, async (tx) => {
    const [row] = await tx
      .select({ epicId: schema.task.epicId })
      .from(schema.task)
      .where(eq(schema.task.id, taskId));
    return row?.epicId;
  });

const epicsOfProject = async (projectId: string): Promise<number> =>
  board.database.withOwner(
    OWNER,
    async (tx) =>
      (await tx.select().from(schema.epic).where(eq(schema.epic.projectId, projectId))).length,
  );

const draft = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: envelope(),
  input: envelope(),
  ...extra,
});

describe('a task and its epic', () => {
  it('[api-130] a task added under a parent in an epic joins it, closed or not, and a parent in another project gives nothing', async () => {
    const token = await issue(board, uniqueName('worker'));
    const side = await makeProject();
    const epic = await makeEpic(undefined, true);
    const parent = uniqueName('parent');
    await seedTask(board, { id: parent, epicId: epic });

    const child = uniqueName('child');
    const added = await call(board, 'machine.add-task', draft(child, { parentId: parent }), {
      token,
    });
    expect(added.status).toBe(200);
    expect(await epicOf(child)).toBe(epic);

    const moved = uniqueName('moved');
    await call(board, 'machine.add-task', draft(moved, { parentId: parent, projectId: side }), {
      token,
    });
    expect(await epicOf(moved)).toBeNull();
  });

  it('[api-130] creating with an epicId puts the task in it over its parent, and an epic of another project is a conflict', async () => {
    const side = await makeProject();
    const parentEpic = await makeEpic();
    const chosen = await makeEpic();
    const foreign = await makeEpic(side);
    const parent = uniqueName('parent');
    await seedTask(board, { id: parent, epicId: parentEpic });

    const explicit = uniqueName('explicit');
    const created = await call(
      board,
      'client.tasks.create',
      draft(explicit, { parentId: parent, epicId: chosen }),
    );
    expect(created.status).toBe(200);
    expect(await epicOf(explicit)).toBe(chosen);

    const refused = await call(
      board,
      'client.tasks.create',
      draft(uniqueName('refused'), { epicId: foreign }),
    );
    expect(refused.status).toBe(409);
    expect(errorCode(refused)).toBe('conflict');
    const unknown = await call(
      board,
      'client.tasks.create',
      draft(uniqueName('unknown'), { epicId: randomUUID() }),
    );
    expect(errorCode(unknown)).toBe('conflict');
  });

  it('[api-130] creating a repeating task with an epicId makes the schedule and its occurrence without the epic', async () => {
    const epic = await makeEpic();
    const id = uniqueName('repeating');
    const created = await call(
      board,
      'client.tasks.create',
      draft(id, { when: { every: 60_000 }, epicId: epic }),
    );
    expect(created.status).toBe(200);
    const occurrence = (created.body as { task: { id: string } | null }).task;
    expect(occurrence).not.toBeNull();
    expect(await epicOf(occurrence!.id)).toBeNull();
  });

  it('[api-130] set-epic sets, clears and accepts a closed epic, and refuses another project’s epic', async () => {
    const side = await makeProject();
    const open = await makeEpic();
    const closed = await makeEpic(undefined, true);
    const foreign = await makeEpic(side);
    const id = uniqueName('task');
    await seedTask(board, { id });

    const set = await call(board, 'client.tasks.set-epic', { id, epicId: open });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ id });
    expect(set.body).not.toHaveProperty('epicId');
    expect(await epicOf(id)).toBe(open);
    expect((await call(board, 'client.tasks.set-epic', { id, epicId: closed })).status).toBe(200);
    expect(await epicOf(id)).toBe(closed);

    const refused = await call(board, 'client.tasks.set-epic', { id, epicId: foreign });
    expect(errorCode(refused)).toBe('conflict');
    expect(await epicOf(id)).toBe(closed);
    const unknownEpic = await call(board, 'client.tasks.set-epic', { id, epicId: randomUUID() });
    expect(errorCode(unknownEpic)).toBe('not-found');
    const unknownTask = await call(board, 'client.tasks.set-epic', { id: 'nope', epicId: open });
    expect(errorCode(unknownTask)).toBe('not-found');

    expect((await call(board, 'client.tasks.set-epic', { id, epicId: null })).status).toBe(200);
    expect(await epicOf(id)).toBeNull();
  });

  it('[api-130] the list and the detail carry epicId only when the request sets withEpic', async () => {
    const epic = await makeEpic();
    const inside = uniqueName('inside');
    const outside = uniqueName('outside');
    await seedTask(board, { id: inside, epicId: epic });
    await seedTask(board, { id: outside });
    const find = <T extends { id: string }>(tasks: readonly T[], id: string) =>
      tasks.find((entry) => entry.id === id);

    const plain = await call(board, 'client.tasks.list', {});
    expect(find(plain.body.tasks, inside)).not.toHaveProperty('epicId');
    const flagged = await call(board, 'client.tasks.list', { withEpic: 'true' } as never);
    expect(find(flagged.body.tasks, inside)?.epicId).toBe(epic);
    expect(find(flagged.body.tasks, outside)?.epicId).toBeNull();

    const bare = await call(board, 'client.tasks.get', { id: inside });
    expect(bare.body).not.toHaveProperty('epicId');
    const withKey = await call(board, 'client.tasks.get', {
      id: inside,
      withEpic: 'true',
    } as never);
    expect(withKey.body.epicId).toBe(epic);
    const without = await call(board, 'client.tasks.get', {
      id: outside,
      withEpic: 'true',
    } as never);
    expect(without.body.epicId).toBeNull();
  });

  it('[api-130] moving a task to another project clears its epic and moving it within its project keeps it', async () => {
    const side = await makeProject();
    const epic = await makeEpic();
    const id = uniqueName('task');
    await seedTask(board, { id, epicId: epic });

    const same = await call(board, 'client.tasks.set-project', {
      id,
      projectId: board.projectId,
      directoryId: null,
    });
    expect(same.status).toBe(200);
    expect(await epicOf(id)).toBe(epic);

    const moved = await call(board, 'client.tasks.set-project', {
      id,
      projectId: side,
      directoryId: null,
    });
    expect(moved.status).toBe(200);
    expect(await epicOf(id)).toBeNull();
  });

  it.each(['move-to-default', 'delete'] as const)(
    '[api-130] deleting a project with then %s leaves none of its epics and no task pointing at one',
    async (then) => {
      const side = await makeProject();
      const epic = await makeEpic(side);
      const id = uniqueName('task');
      await seedTask(board, { id, projectId: side, epicId: epic });

      const answer = await call(board, 'client.projects.delete', { id: side, then });
      expect(answer.status).toBe(200);
      expect(await epicsOfProject(side)).toBe(0);
      const left = await board.database.withOwner(OWNER, async (tx) => {
        const [row] = await tx.select().from(schema.task).where(eq(schema.task.id, id));
        return row;
      });
      if (then === 'delete') expect(left).toBeUndefined();
      else expect(left).toMatchObject({ projectId: board.projectId, epicId: null });
    },
  );

  it('[api-130] deleting a project that holds only an epic removes the epic', async () => {
    const side = await makeProject();
    await makeEpic(side);
    expect((await call(board, 'client.projects.delete', { id: side })).status).toBe(200);
    expect(await epicsOfProject(side)).toBe(0);
  });
});
