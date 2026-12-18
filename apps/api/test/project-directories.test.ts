import { randomUUID } from 'node:crypto';

import { NO_DIRECTORY_IN_PROJECT, wireDirectory } from '@rumo/contract';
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

const worker = async () => {
  const name = uniqueName('worker');
  return { name, token: await issue(board, name) };
};

const seedDirectory = async (
  machineId: string,
  extra: Partial<typeof schema.directory.$inferInsert> = {},
): Promise<string> => {
  const id = randomUUID();
  await board.database.withOwner(OWNER, (tx) =>
    tx.insert(schema.directory).values({
      id,
      machineId,
      projectId: board.projectId,
      path: envelope(),
      ...extra,
    }),
  );
  return id;
};

const seed = async (extra: Partial<typeof schema.task.$inferInsert> = {}): Promise<string> => {
  const id = uniqueName('task');
  await seedTask(board, { id, ...extra });
  return id;
};

const claim = (id: string, who: { name: string; token: string }) =>
  call(board, 'machine.claim-task', { id, machine: who.name }, { token: who.token });

const usedAt = async (directoryId: string): Promise<Date | null> =>
  board.database.withOwner(OWNER, async (tx) => {
    const [row] = await tx
      .select({ at: schema.directory.lastUsedAt })
      .from(schema.directory)
      .where(eq(schema.directory.id, directoryId));
    return row?.at ?? null;
  });

describe('a claim picks the folder from the task project', () => {
  it('takes the only directory the machine has in the project and stamps its use', async () => {
    const who = await worker();
    const only = await seedDirectory(who.name);
    const id = await seed();

    const claimed = await claim(id, who);
    expect(claimed.status).toBe(200);
    expect(claimed.body).toMatchObject({ status: 'running', directoryId: only });
    expect(await usedAt(only)).not.toBeNull();
  });

  it('takes the directory the machine used last when it has several', async () => {
    const who = await worker();
    const older = await seedDirectory(who.name, { lastUsedAt: new Date('2026-01-01T00:00:00Z') });
    const newer = await seedDirectory(who.name, { lastUsedAt: new Date('2026-02-01T00:00:00Z') });
    await seedDirectory(who.name);
    const id = await seed();

    const claimed = await claim(id, who);
    expect(claimed.body).toMatchObject({ directoryId: newer });
    expect((await usedAt(newer))!.getTime()).toBeGreaterThan(new Date('2026-02-01').getTime());
    expect(await usedAt(older)).toEqual(new Date('2026-01-01T00:00:00Z'));
  });

  it('refuses with the no-directory message and leaves the task in todo when the machine has several and used none', async () => {
    const who = await worker();
    await seedDirectory(who.name);
    await seedDirectory(who.name);
    const id = await seed();

    const refused = await claim(id, who);
    expect(refused.status).toBe(409);
    expect(errorCode(refused)).toBe('conflict');
    expect(refused.body.error?.message).toBe(NO_DIRECTORY_IN_PROJECT);
    const [row] = await board.database.withOwner(OWNER, (tx) =>
      tx.select().from(schema.task).where(eq(schema.task.id, id)),
    );
    expect(row).toMatchObject({ status: 'todo', directoryId: null, machine: null });
  });

  it('refuses with the no-directory message when the machine has none in the project', async () => {
    const who = await worker();
    const other = await worker();
    await seedDirectory(other.name);
    const id = await seed();

    const refused = await claim(id, who);
    expect(refused.status).toBe(409);
    expect(refused.body.error?.message).toBe(NO_DIRECTORY_IN_PROJECT);
    expect((await claim(id, other)).status).toBe(200);
  });

  it('stamps the use of the directory a task is pinned to', async () => {
    const who = await worker();
    const pinned = await seedDirectory(who.name);
    await seedDirectory(who.name);
    const id = await seed({ directoryId: pinned, machine: who.name });

    const claimed = await claim(id, who);
    expect(claimed.body).toMatchObject({ directoryId: pinned });
    expect(await usedAt(pinned)).not.toBeNull();
  });

  it('picks the directory for a legacy-directory task and for a resumed task', async () => {
    const who = await worker();
    const only = await seedDirectory(who.name);
    const legacy = await seed({ legacyDirectory: envelope() });
    const resumed = await seed({ next: 'resume', sessionId: randomUUID() });

    expect((await claim(legacy, who)).body).toMatchObject({ status: 'running', directoryId: only });
    expect((await claim(resumed, who)).body).toMatchObject({
      status: 'running',
      directoryId: only,
    });
  });
});

describe('the directory list', () => {
  it('carries lastUsedAt only when asked, and the plain answer parses as the 1.6 shape', async () => {
    const who = await worker();
    const used = await seedDirectory(who.name, { lastUsedAt: new Date('2026-01-01T00:00:00Z') });
    const never = await seedDirectory(who.name);

    const plain = await call(board, 'client.directories.list', { machine: who.name });
    expect(plain.body.directories).toHaveLength(2);
    for (const entry of plain.body.directories) {
      expect(wireDirectory.safeParse(entry).success).toBe(true);
    }

    const withUse = await call(board, 'client.directories.list', {
      machine: who.name,
      withLastUsed: 'true',
    } as never);
    const byId = new Map(withUse.body.directories.map((entry) => [entry.id, entry]));
    expect(byId.get(used)?.lastUsedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(byId.get(never)?.lastUsedAt).toBeNull();
  });
});

describe('directory requests', () => {
  const draft = (machine: string, extra: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    machine,
    projectId: board.projectId,
    path: envelope(),
    ...extra,
  });

  const requestsOf = async (project?: string) =>
    (await call(board, 'client.directories.requests', project === undefined ? {} : { project }))
      .body.requests;

  it('lists an added request as pending and shows the machine only its own', async () => {
    const mine = await worker();
    const theirs = await worker();
    const request = draft(mine.name);
    expect((await call(board, 'client.directories.request-add', request)).status).toBe(200);
    await call(board, 'client.directories.request-add', draft(theirs.name));

    expect((await requestsOf(board.projectId)).find((entry) => entry.id === request.id)).toEqual({
      id: request.id,
      machine: mine.name,
      projectId: board.projectId,
      path: request.path,
      state: 'pending',
      reason: null,
      createdAt: expect.any(String),
    });
    const seen = await call(board, 'machine.directory-requests', {}, { token: mine.token });
    expect(seen.body.requests).toEqual([
      { id: request.id, projectId: board.projectId, path: request.path },
    ]);
  });

  it('deletes a request the machine answered added and keeps one it refused, with the reason', async () => {
    const who = await worker();
    const added = draft(who.name);
    const refused = draft(who.name);
    await call(board, 'client.directories.request-add', added);
    await call(board, 'client.directories.request-add', refused);

    expect(
      (
        await call(
          board,
          'machine.answer-directory-request',
          { id: added.id, outcome: 'added' },
          { token: who.token },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          board,
          'machine.answer-directory-request',
          { id: refused.id, outcome: 'refused', reason: 'not-found' },
          { token: who.token },
        )
      ).status,
    ).toBe(200);

    const left = (await requestsOf()).filter((entry) => entry.machine === who.name);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: refused.id, state: 'refused', reason: 'not-found' });
    const pending = await call(board, 'machine.directory-requests', {}, { token: who.token });
    expect(pending.body.requests).toEqual([]);
  });

  it('answers not-found to a machine that answers a request of another machine or one already answered', async () => {
    const owner = await worker();
    const stranger = await worker();
    const request = draft(owner.name);
    await call(board, 'client.directories.request-add', request);
    const answer = { id: request.id, outcome: 'added' } as const;

    const foreign = await call(board, 'machine.answer-directory-request', answer, {
      token: stranger.token,
    });
    expect(foreign.status).toBe(404);
    expect(
      (await call(board, 'machine.answer-directory-request', answer, { token: owner.token }))
        .status,
    ).toBe(200);
    const again = await call(board, 'machine.answer-directory-request', answer, {
      token: owner.token,
    });
    expect(again.status).toBe(404);
  });

  it('dismisses a request, and an unknown one is not-found', async () => {
    const who = await worker();
    const request = draft(who.name);
    await call(board, 'client.directories.request-add', request);

    expect(
      (await call(board, 'client.directories.dismiss-request', { id: request.id })).status,
    ).toBe(200);
    expect((await requestsOf()).some((entry) => entry.id === request.id)).toBe(false);
    const missing = await call(board, 'client.directories.dismiss-request', { id: request.id });
    expect(missing.status).toBe(404);
  });

  it('drops the requests of a machine that is revoked and of a project that is deleted', async () => {
    const gone = await worker();
    const revoked = draft(gone.name);
    await call(board, 'client.directories.request-add', revoked);
    expect((await call(board, 'client.machines.revoke', { name: gone.name })).status).toBe(200);
    expect((await requestsOf()).some((entry) => entry.id === revoked.id)).toBe(false);

    const who = await worker();
    const side = randomUUID();
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: side, position: 5 }),
    );
    const request = draft(who.name, { projectId: side });
    await call(board, 'client.directories.request-add', request);
    expect(await requestsOf(side)).toHaveLength(1);
    await board.database.withOwner(OWNER, (tx) =>
      tx.delete(schema.project).where(eq(schema.project.id, side)),
    );
    expect((await requestsOf()).some((entry) => entry.id === request.id)).toBe(false);
  });

  it('refuses a request for an archived project, an unknown project or machine, and a taken id', async () => {
    const who = await worker();
    const archived = randomUUID();
    await board.database.withOwner(OWNER, (tx) =>
      tx.insert(schema.project).values({ id: archived, position: 6, archivedAt: new Date() }),
    );

    const onArchived = await call(
      board,
      'client.directories.request-add',
      draft(who.name, { projectId: archived }),
    );
    expect(onArchived.status).toBe(409);
    const noProject = await call(
      board,
      'client.directories.request-add',
      draft(who.name, { projectId: randomUUID() }),
    );
    expect(noProject.status).toBe(404);
    const noMachine = await call(board, 'client.directories.request-add', draft('nobody'));
    expect(noMachine.status).toBe(404);

    const taken = draft(who.name);
    await call(board, 'client.directories.request-add', taken);
    expect((await call(board, 'client.directories.request-add', taken)).status).toBe(409);
    const known = await seedDirectory(who.name);
    expect(
      (await call(board, 'client.directories.request-add', draft(who.name, { id: known }))).status,
    ).toBe(409);
  });

  it('refuses the request after twenty pending ones, and a refused one does not count', async () => {
    const own = await startBoard();
    try {
      const who = uniqueName('worker');
      await issue(own, who);
      const send = (index: number) =>
        call(own, 'client.directories.request-add', {
          id: randomUUID(),
          machine: who,
          projectId: own.projectId,
          path: envelope(40 + index),
        });
      for (let index = 0; index < 20; index += 1) expect((await send(index)).status).toBe(200);
      const over = await send(20);
      expect(over.status).toBe(409);
      expect(errorCode(over)).toBe('conflict');

      const [stored] = (await call(own, 'client.directories.requests', {})).body.requests;
      await own.database.withOwner(OWNER, (tx) =>
        tx
          .update(schema.directoryRequest)
          .set({ state: 'refused', reason: 'too-many' })
          .where(eq(schema.directoryRequest.id, stored!.id)),
      );
      expect((await send(21)).status).toBe(200);
    } finally {
      await own.close();
    }
  });
});
