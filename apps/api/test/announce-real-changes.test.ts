import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as schema from '../src/db/schema/index.js';
import {
  OWNER,
  blind,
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

beforeAll(async () => {
  board = await startBoard();
});

afterAll(async () => {
  await board.close();
});

interface Enrolled {
  name: string;
  token: string;
}

const enrolled = async (): Promise<Enrolled> => {
  const name = uniqueName('box');
  return { name, token: await issue(board, name) };
};

const runningTask = async (
  { name }: Enrolled,
  extra: Partial<typeof schema.task.$inferInsert> = {},
) => {
  const id = uniqueName('task');
  const run = uniqueName('run-identifier');
  await seedTask(board, { id, status: 'running', machine: name, runId: run, ...extra });
  return { id, run };
};

const ok = async (answer: Promise<{ status: number; body: unknown }>) => {
  const reply = await answer;
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply;
};

const heardFrom = async (act: () => Promise<unknown>): Promise<string[]> => {
  const heard = await listen(board);
  await act();
  return heard.map((message) => message.kind).sort();
};

const send = async (id: string) => {
  await ok(call(board, 'client.tasks.send', { id, message: { body: envelope() } }));
  const [sent] = await board.database.withOwner(OWNER, (tx) =>
    tx.select({ id: schema.note.id }).from(schema.note).where(eq(schema.note.taskId, id)),
  );
  return sent!.id;
};

const addPr = async (machine: Enrolled, id: string) => {
  await ok(call(board, 'machine.add-pr', { id, pr: envelope() }, { token: machine.token }));
  const [pr] = await board.database.withOwner(OWNER, (tx) =>
    tx.select({ id: schema.taskPr.id }).from(schema.taskPr).where(eq(schema.taskPr.taskId, id)),
  );
  return pr!.id;
};

type Command = (machine: Enrolled) => Promise<() => Promise<unknown>>;

const storing =
  (name: 'machine.set-catalog' | 'machine.set-usage' | 'machine.set-feeds'): Command =>
  async ({ token }) => {
    const field = name.slice('machine.set-'.length);
    const input = { [field]: envelope(), index: blind('I') } as never;
    return () => ok(call(board, name, input, { token }));
  };

const CASES: { title: string; first: string[]; arrange: Command }[] = [
  {
    title: 'set-watches with null on null',
    first: [],
    arrange: async (machine) => {
      const { id } = await runningTask(machine);
      const { token } = machine;
      return () => ok(call(board, 'machine.set-watches', { id, watches: null }, { token }));
    },
  },
  {
    title: 'set-watches with the stored text',
    first: ['change'],
    arrange: async (machine) => {
      const { id } = await runningTask(machine, { watches: envelope(60, 'O') });
      const { token } = machine;
      return () => ok(call(board, 'machine.set-watches', { id, watches: envelope(60) }, { token }));
    },
  },
  {
    title: 'set-watches with null on a stored text',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id } = await runningTask(machine, { watches: envelope(60, 'O') });
      const { token } = machine;
      return () => ok(call(board, 'machine.set-watches', { id, watches: null }, { token }));
    },
  },
  {
    title: 'ack-watch-stops',
    first: ['change'],
    arrange: async (machine) => {
      const { id } = await runningTask(machine);
      const watchId = 'a1b2c3d4e5f60718';
      await ok(call(board, 'client.tasks.stop-watch', { id, watchId }));
      const { token } = machine;
      return () => ok(call(board, 'machine.ack-watch-stops', { id, ids: [watchId] }, { token }));
    },
  },
  {
    title: 'ack-messages of a note',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id, run } = await runningTask(machine);
      const ids = [await send(id)];
      const { token } = machine;
      return () => ok(call(board, 'machine.ack-messages', { id, run, ids }, { token }));
    },
  },
  {
    title: 'ack-messages of a stop request',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id, run } = await runningTask(machine, { stopRequestedAt: new Date() });
      const { token } = machine;
      return () =>
        ok(call(board, 'machine.ack-messages', { id, run, ids: [], stop: true }, { token }));
    },
  },
  {
    title: 'set-pr-states of the prompt',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id } = await runningTask(machine);
      const { token } = machine;
      return () => ok(call(board, 'machine.set-pr-states', { id, prompt: 'open' }, { token }));
    },
  },
  {
    title: 'set-pr-states of a pull request',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id } = await runningTask(machine);
      const prs = [{ id: await addPr(machine, id), state: 'merged' as const }];
      const { token } = machine;
      return () => ok(call(board, 'machine.set-pr-states', { id, prs }, { token }));
    },
  },
  { title: 'set-catalog', first: ['change'], arrange: storing('machine.set-catalog') },
  { title: 'set-usage', first: ['change'], arrange: storing('machine.set-usage') },
  { title: 'set-feeds', first: ['change'], arrange: storing('machine.set-feeds') },
  {
    title: 'ack-feed-requests',
    first: ['change'],
    arrange: async ({ name, token }) => {
      await ok(
        call(board, 'machine.set-feeds', { feeds: envelope(), index: blind('F') }, { token }),
      );
      const id = 'aaaaaaaaaaaaaaaa';
      await ok(call(board, 'client.feeds.request', { machine: name, action: 'run', id }));
      return () =>
        ok(call(board, 'machine.ack-feed-requests', { requests: [`run:${id}`] }, { token }));
    },
  },
  {
    title: 'apply-title-rule',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id, run } = await runningTask(machine);
      const input = { id, run, icon: envelope(40, 'J') };
      const { token } = machine;
      return () => ok(call(board, 'machine.apply-title-rule', input, { token }));
    },
  },
];

describe('announcements of machine commands', () => {
  it.each(CASES)(
    '[api-153] $title announces what it changes and nothing on the repeat',
    async ({ first, arrange }) => {
      const command = await arrange(await enrolled());
      expect(await heardFrom(command)).toEqual(first);
      expect(await heardFrom(command)).toEqual([]);
    },
  );

  it('[api-153] run-inbox announces nothing on the first read, an empty read or a pending message', async () => {
    const machine = await enrolled();
    const { id, run } = await runningTask(machine);
    const { token } = machine;
    const read = () => ok(call(board, 'machine.run-inbox', { id, run }, { token }));

    expect(await heardFrom(read)).toEqual([]);
    expect(await heardFrom(read)).toEqual([]);

    const sent = await send(id);
    let answer: unknown;
    expect(await heardFrom(async () => (answer = (await read()).body))).toEqual([]);
    expect(answer).toMatchObject({ messages: [{ id: sent }] });
  });

  it('[api-153] a command from another machine is refused although it would change nothing', async () => {
    const { id } = await runningTask(await enrolled());
    const { token } = await enrolled();
    const refused = await call(board, 'machine.set-watches', { id, watches: null }, { token });
    expect(refused.status).toBe(409);
  });
});

const sealed = () => ({ title: envelope(), input: envelope() });

const REPEATS: { title: string; first: string[]; arrange: Command }[] = [
  {
    title: '[api-164] client tasks/create announces the first create and nothing on the repeat',
    first: ['change', 'tasks'],
    arrange: async () => {
      const input = { id: uniqueName('made'), ...sealed() };
      return () => ok(call(board, 'client.tasks.create', input));
    },
  },
  {
    title: '[api-164] add-task announces the first create and nothing on the repeat',
    first: ['change', 'tasks'],
    arrange: async ({ token }) => {
      const input = { id: uniqueName('added'), ...sealed() };
      return () => ok(call(board, 'machine.add-task', input, { token }));
    },
  },
  {
    title: '[api-164] client tasks/fork announces the first create and nothing on the repeat',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id: parentId } = await runningTask(machine, { sessionId: randomUUID() });
      const input = { id: uniqueName('fork'), parentId, ...sealed(), directoryId: null };
      return () => ok(call(board, 'client.tasks.fork', input));
    },
  },
  {
    title:
      '[api-165] client tasks/create of a repeating task announces the first create and nothing on the repeat',
    first: ['change', 'tasks'],
    arrange: async () => {
      const input = { id: uniqueName('nightly'), ...sealed(), when: { every: 3_600_000 } };
      return () => ok(call(board, 'client.tasks.create', input));
    },
  },
  {
    title: '[api-165] add-schedule announces the first create and nothing on the repeat',
    first: ['change', 'tasks'],
    arrange: async ({ token }) => {
      const input = { id: uniqueName('hourly'), ...sealed(), everyMs: 3_600_000 };
      return () => ok(call(board, 'machine.add-schedule', input, { token }));
    },
  },
  {
    title:
      '[api-129] epics/create from a task announces the first create and nothing on the repeat',
    first: ['change', 'tasks'],
    arrange: async (machine) => {
      const { id: taskId } = await runningTask(machine);
      const input = { id: randomUUID(), taskId, name: envelope(), icon: null };
      return () => ok(call(board, 'client.epics.create', input));
    },
  },
  {
    title:
      '[api-143] epics/create in a project announces the first create and nothing on the repeat',
    first: ['change'],
    arrange: async () => {
      const input = { id: randomUUID(), projectId: board.projectId, name: envelope(), icon: null };
      return () => ok(call(board, 'client.epics.create', input));
    },
  },
  {
    title: '[api-166] projects/create announces the first create and nothing on the repeat',
    first: ['change'],
    arrange: async () => {
      const input = { id: randomUUID(), name: envelope(), icon: null };
      return () => ok(call(board, 'client.projects.create', input));
    },
  },
];

describe('[api-164] [api-165] [api-166] announcements of a repeated create', () => {
  it.each(REPEATS)('$title', async ({ first, arrange }) => {
    const command = await arrange(await enrolled());
    expect(await heardFrom(command)).toEqual(first);
    expect(await heardFrom(command)).toEqual([]);
  });
});

describe('announcements of a feed request', () => {
  it('[api-092] a new request wakes the machines and a repeat or a refusal announces nothing', async () => {
    const { name } = await enrolled();
    const id = 'bbbbbbbbbbbbbbbb';
    const request = (action: 'pause' | 'resume') => () =>
      ok(call(board, 'client.feeds.request', { machine: name, action, id }));

    expect(await heardFrom(request('pause'))).toEqual(['change', 'tasks']);
    expect(await heardFrom(request('pause'))).toEqual([]);
    expect(await heardFrom(request('resume'))).toEqual(['change', 'tasks']);

    let status: number | undefined;
    const unknown = { machine: uniqueName('gone'), action: 'run' as const, id };
    expect(
      await heardFrom(async () => {
        status = (await call(board, 'client.feeds.request', unknown)).status;
      }),
    ).toEqual([]);
    expect(status).toBe(404);
  });
});
