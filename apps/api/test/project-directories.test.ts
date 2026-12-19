import { randomUUID } from 'node:crypto';

import { NO_DIRECTORY_IN_PROJECT, wireDirectory } from '@rumo/contract';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema/index.js';
import { rowsOf } from './integration/support.js';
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

describe('the migrated schema', () => {
  it('[api-139] the database holds no directory_request table', async () => {
    const tables = await board.database.withOwner(OWNER, (tx) =>
      rowsOf(tx, sql`select tablename from pg_tables where tablename = 'directory_request'`),
    );
    expect(tables).toEqual([]);
  });
});
