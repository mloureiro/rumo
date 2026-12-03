import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema/index.js';
import {
  OWNER,
  call,
  listen,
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

const proposal = (extra: Partial<typeof schema.task.$inferInsert> = {}) => ({
  id: uniqueName('proposal'),
  status: 'backlog' as const,
  proposed: true,
  createdBy: 'agent' as const,
  ...extra,
});

const seenAt = async (id: string, owner = OWNER): Promise<Date | null | undefined> =>
  board.database.withOwner(owner, async (tx) => {
    const [row] = await tx
      .select({ at: schema.task.proposalSeenAt })
      .from(schema.task)
      .where(eq(schema.task.id, id));
    return row?.at;
  });

describe('proposal seen state', () => {
  it('[api-128] marking sets the time on the owner’s unseen proposals and leaves everything else as it was', async () => {
    const unseen = proposal();
    const already = proposal({ proposalSeenAt: new Date('2026-01-01T00:00:00.000Z') });
    const userTask = { id: uniqueName('user'), status: 'backlog' as const };
    await seedTask(board, unseen);
    await seedTask(board, already);
    await seedTask(board, userTask);

    const other = 'other-owner';
    const otherId = uniqueName('theirs');
    const otherProject = randomUUID();
    await board.database.withOwner(other, async (tx) => {
      await tx.insert(schema.appUser).values({ username: other });
      await tx.insert(schema.project).values({ id: otherProject, isDefault: true, position: 0 });
      await tx.insert(schema.task).values({
        ...proposal({ id: otherId }),
        title: 'abe1.' + 'A'.repeat(40),
        input: 'abe1.' + 'A'.repeat(40),
        position: 1,
        projectId: otherProject,
      });
    });

    const answer = await call(board, 'client.tasks.mark-proposals-seen', {
      ids: [unseen.id, already.id, userTask.id, otherId, 'no-such-task'],
    });
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({});

    const first = await seenAt(unseen.id);
    expect(first).toBeInstanceOf(Date);
    expect((await seenAt(already.id))?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(await seenAt(userTask.id)).toBeNull();
    expect(await seenAt(otherId, other)).toBeNull();

    await call(board, 'client.tasks.mark-proposals-seen', { ids: [unseen.id] });
    expect((await seenAt(unseen.id))?.getTime()).toBe(first?.getTime());
  });

  it('[api-128] the list carries the seen time only when the request sets withProposalSeen', async () => {
    const seen = proposal({ proposalSeenAt: new Date('2026-02-02T00:00:00.000Z') });
    const unseen = proposal();
    await seedTask(board, seen);
    await seedTask(board, unseen);
    const find = <T extends { id: string }>(tasks: readonly T[], id: string): T | undefined =>
      tasks.find((entry) => entry.id === id);

    const plain = await call(board, 'client.tasks.list', {});
    expect(plain.status).toBe(200);
    expect(find(plain.body.tasks, seen.id)).not.toHaveProperty('proposalSeenAt');

    const flagged = await call(board, 'client.tasks.list', { withProposalSeen: 'true' } as never);
    expect(find(flagged.body.tasks, seen.id)?.proposalSeenAt).toBe('2026-02-02T00:00:00.000Z');
    expect(find(flagged.body.tasks, unseen.id)?.proposalSeenAt).toBeNull();

    const detail = await call(board, 'client.tasks.get', { id: seen.id });
    expect(detail.body.task).not.toHaveProperty('proposalSeenAt');
  });

  it('[api-128] marking announces a task change to the owner', async () => {
    const heard = await listen(board);
    const target = proposal();
    await seedTask(board, target);
    await call(board, 'client.tasks.mark-proposals-seen', { ids: [target.id] });
    expect(heard).toContainEqual({ kind: 'change' });
  });
});
