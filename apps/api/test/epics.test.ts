import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { maxEnvelopeLength } from '@rumo/contract';

import * as schema from '../src/db/schema/index.js';
import {
  OWNER,
  call,
  envelope,
  errorCode,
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

const seedRoot = async (): Promise<string> => {
  const id = uniqueName('seed');
  await seedTask(board, { id });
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

const makeEpic = async (taskId: string, extra: { id?: string; name?: string } = {}) => {
  const id = extra.id ?? randomUUID();
  const reply = await call(board, 'client.epics.create', {
    id,
    taskId,
    name: extra.name ?? envelope(),
    icon: null,
  });
  return { id, reply };
};

const rootOf = async (id: string): Promise<unknown> => {
  const { epics } = (await call(board, 'client.epics.list', { withRoot: 'true' })).body;
  return epics.find((entry) => entry.id === id)?.rootTaskId;
};

const listed = async () => (await call(board, 'client.epics.list', {})).body.epics;

describe('epics', () => {
  it('[api-129] making a task an epic puts it and every follow-up under it in the epic, leaves another project out and moves one already in an epic', async () => {
    const side = randomUUID();
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: side, position: 1 }),
    );
    const earlier = await makeEpic(await seedRoot());
    const root = uniqueName('root');
    const child = uniqueName('child');
    const grandchild = uniqueName('grandchild');
    const elsewhere = uniqueName('elsewhere');
    const bystander = uniqueName('bystander');
    await seedTask(board, { id: root });
    await seedTask(board, { id: child, parentId: root });
    await seedTask(board, { id: grandchild, parentId: child });
    await seedTask(board, { id: elsewhere, parentId: child, projectId: side });
    await seedTask(board, { id: bystander });
    await board.database.withOwner(OWNER, (tx) =>
      tx.update(schema.task).set({ epicId: earlier.id }).where(eq(schema.task.id, grandchild)),
    );

    const created = await makeEpic(root);

    expect(created.reply.status).toBe(200);
    expect(created.reply.body).toEqual({});
    expect(await epicOf(root)).toBe(created.id);
    expect(await epicOf(child)).toBe(created.id);
    expect(await epicOf(grandchild)).toBe(created.id);
    expect(await epicOf(elsewhere)).toBeNull();
    expect(await epicOf(bystander)).toBeNull();
    const stored = (await listed()).find((entry) => entry.id === created.id);
    expect(stored).toMatchObject({ projectId: board.projectId, closedAt: null, icon: null });
  });

  it('[api-129] the same epic made twice from a task answers both and leaves out a follow-up taken out between', async () => {
    const root = uniqueName('root');
    const child = uniqueName('child');
    await seedTask(board, { id: root });
    await seedTask(board, { id: child, parentId: root });
    const first = await makeEpic(root);
    await board.database.withOwner(OWNER, (tx) =>
      tx.update(schema.task).set({ epicId: null }).where(eq(schema.task.id, child)),
    );

    const again = await makeEpic(root, { id: first.id });

    expect([again.reply.status, again.reply.body]).toEqual([200, {}]);
    expect((await listed()).filter((entry) => entry.id === first.id)).toHaveLength(1);
    expect(await epicOf(child)).toBeNull();
  });

  it('[api-129] an epic id taken by an epic the task is not in is a conflict and an unknown task is not-found', async () => {
    const first = await makeEpic(await seedRoot());
    const taken = await makeEpic(await seedRoot(), { id: first.id });
    expect(taken.reply.status).toBe(409);
    expect(errorCode(taken.reply)).toBe('conflict');
    const unknown = await makeEpic('no-such-task');
    expect(unknown.reply.status).toBe(404);
    expect(errorCode(unknown.reply)).toBe('not-found');
  });

  it('[api-129] list returns the open and the closed epics of the owner and none of another account', async () => {
    const open = await makeEpic(await seedRoot());
    const closed = await makeEpic(await seedRoot());
    await call(board, 'client.epics.close', { id: closed.id });

    const other = 'other-owner';
    const theirs = randomUUID();
    await board.database.withOwner(other, async (tx) => {
      const project = randomUUID();
      await tx.insert(schema.appUser).values({ username: other });
      await tx.insert(schema.project).values({ id: project, isDefault: true, position: 0 });
      await tx.insert(schema.epic).values({ id: theirs, projectId: project, name: envelope() });
    });

    const ids = (await listed()).map((entry) => entry.id);
    expect(ids).toContain(open.id);
    expect(ids).toContain(closed.id);
    expect(ids).not.toContain(theirs);
    expect((await call(board, 'client.epics.close', { id: theirs })).status).toBe(404);
  });

  it('[api-129] a task whose sealed title is as long as a title may be becomes an epic under that name', async () => {
    const longest = envelope(maxEnvelopeLength('title') - 5);
    const root = uniqueName('long');
    await seedTask(board, { id: root, title: longest });
    const { id, reply } = await makeEpic(root, { name: longest });
    expect(reply.status).toBe(200);
    expect((await listed()).find((entry) => entry.id === id)?.name).toBe(longest);
    const tooLong = await makeEpic(await seedRoot(), {
      name: envelope(maxEnvelopeLength('title')),
    });
    expect(tooLong.reply.status).toBe(400);
  });

  it('[api-129] rename changes the sealed name and icon, and close and reopen are idempotent and keep the tasks in the epic', async () => {
    const root = uniqueName('root');
    await seedTask(board, { id: root });
    const { id } = await makeEpic(root);

    const renamed = await call(board, 'client.epics.update', {
      id,
      name: envelope(41),
      icon: envelope(42),
    });
    expect(renamed.status).toBe(200);
    expect((await listed()).find((entry) => entry.id === id)).toMatchObject({
      name: envelope(41),
      icon: envelope(42),
    });

    await call(board, 'client.epics.close', { id });
    const closedAt = (await listed()).find((entry) => entry.id === id)?.closedAt;
    expect(closedAt).toEqual(expect.any(String));
    await call(board, 'client.epics.close', { id });
    expect((await listed()).find((entry) => entry.id === id)?.closedAt).toBe(closedAt);
    expect(await epicOf(root)).toBe(id);

    await call(board, 'client.epics.reopen', { id });
    await call(board, 'client.epics.reopen', { id });
    expect((await listed()).find((entry) => entry.id === id)?.closedAt).toBeNull();
    expect(await epicOf(root)).toBe(id);
  });

  it('[api-181] the list tells the task an epic was made from only when asked, and null for an epic made with no task', async () => {
    const root = await seedRoot();
    const { id } = await makeEpic(root);
    const empty = randomUUID();
    await call(board, 'client.epics.create', {
      id: empty,
      projectId: board.projectId,
      name: envelope(),
      icon: null,
    });

    expect(await rootOf(id)).toBe(root);
    expect(await rootOf(empty)).toBeNull();
    expect((await listed()).filter((entry) => 'rootTaskId' in entry)).toEqual([]);
  });

  it('[api-181] the root leaves the epic, joins another, moves project and is deleted freely, and the epic then has none', async () => {
    const side = randomUUID();
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: side, position: 6 }),
    );
    const root = await seedRoot();
    const { id } = await makeEpic(root);
    const setEpic = (epicId: string | null) =>
      call(board, 'client.tasks.set-epic', { id: root, epicId });

    expect((await setEpic(null)).status).toBe(200);
    expect(await rootOf(id)).toBeNull();
    expect((await setEpic(id)).status).toBe(200);
    expect(await rootOf(id)).toBe(root);

    const second = await makeEpic(root);
    expect([await rootOf(id), await rootOf(second.id)]).toEqual([null, root]);

    const moved = await call(board, 'client.tasks.set-project', {
      id: root,
      projectId: side,
      directoryId: null,
    });
    expect(moved.status).toBe(200);
    expect(await rootOf(second.id)).toBeNull();

    const gone = await seedRoot();
    const third = await makeEpic(gone);
    await board.database.withOwner(OWNER, (tx) =>
      tx.delete(schema.task).where(eq(schema.task.id, gone)),
    );
    expect(await rootOf(third.id)).toBeNull();
    expect((await call(board, 'client.epics.delete', { id: third.id })).status).toBe(200);
  });

  it('[api-129] delete keeps the tasks and clears their epic, and an unknown epic is not-found', async () => {
    const root = uniqueName('root');
    const child = uniqueName('child');
    await seedTask(board, { id: root });
    await seedTask(board, { id: child, parentId: root });
    const { id } = await makeEpic(root);

    const deleted = await call(board, 'client.epics.delete', { id });
    expect(deleted.status).toBe(200);
    expect((await listed()).map((entry) => entry.id)).not.toContain(id);
    expect(await epicOf(root)).toBeNull();
    expect(await epicOf(child)).toBeNull();
    const again = await call(board, 'client.epics.delete', { id });
    expect(errorCode(again)).toBe('not-found');
  });

  it('[api-129] the database refuses a task in an epic of another project', async () => {
    const side = randomUUID();
    const root = uniqueName('root');
    await seedTask(board, { id: root });
    const { id } = await makeEpic(root);
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: side, position: 2 }),
    );
    await expect(
      board.database.withOwner(OWNER, (tx) =>
        tx.update(schema.task).set({ projectId: side }).where(eq(schema.task.id, root)),
      ),
    ).rejects.toThrow();
    expect(await epicOf(root)).toBe(id);
  });

  it('[api-143] an epic made in a project with no task is listed there, open, and no task of the project joins it', async () => {
    const side = randomUUID();
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: side, position: 3 }),
    );
    const bystander = uniqueName('bystander');
    await seedTask(board, { id: bystander, projectId: side });
    const heard: unknown[] = [];
    await board.events.subscribe(OWNER, (message) => heard.push(message));
    const id = randomUUID();

    const created = await call(board, 'client.epics.create', {
      id,
      projectId: side,
      name: envelope(),
      icon: null,
    });

    expect(created.status).toBe(200);
    expect(created.body).toEqual({});
    expect((await listed()).find((entry) => entry.id === id)).toMatchObject({
      projectId: side,
      closedAt: null,
    });
    expect(await epicOf(bystander)).toBeNull();
    expect(heard.length).toBeGreaterThan(0);
  });

  it('[api-143] an unknown or foreign project is not-found, an archived project or an id taken in another project a conflict, and a repeat is answered', async () => {
    const theirs = randomUUID();
    await board.database.withOwner('foreign-owner', async (tx) => {
      await tx.insert(schema.appUser).values({ username: 'foreign-owner' });
      await tx.insert(schema.project).values({ id: theirs, isDefault: true, position: 0 });
    });
    const archived = randomUUID();
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: archived, position: 4, archivedAt: new Date() }),
    );
    const taken = await makeEpic(await seedRoot());
    const create = (projectId: string, id: string = randomUUID()) =>
      call(board, 'client.epics.create', { id, projectId, name: envelope(), icon: null });

    for (const projectId of [randomUUID(), theirs])
      expect(errorCode(await create(projectId))).toBe('not-found');
    expect(errorCode(await create(archived))).toBe('conflict');
    const side = randomUUID();
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: side, position: 5 }),
    );
    expect(errorCode(await create(side, taken.id))).toBe('conflict');
    const repeated = await create(board.projectId, taken.id);
    expect([repeated.status, repeated.body]).toEqual([200, {}]);
  });

  it('[api-129] creating, closing and deleting an epic announces a change', async () => {
    const heard: unknown[] = [];
    await board.events.subscribe(OWNER, (message) => heard.push(message));
    const root = uniqueName('root');
    await seedTask(board, { id: root });
    const { id } = await makeEpic(root);
    const afterCreate = heard.length;
    await call(board, 'client.epics.close', { id });
    const afterClose = heard.length;
    await call(board, 'client.epics.delete', { id });
    expect(afterCreate).toBeGreaterThan(0);
    expect(afterClose).toBeGreaterThan(afterCreate);
    expect(heard.length).toBeGreaterThan(afterClose);
  });
});
