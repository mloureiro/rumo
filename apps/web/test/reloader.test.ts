import { listClientTasksRoute } from '@rumo/contract';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLiveReload, MACHINES_GAP_MS } from '../src/tasks/live-reload.js';
import { createReloader, type Reloader } from '../src/tasks/reloader.js';
import { boardKey, tasksKey } from '../src/tasks/task-list.js';

const GAP = 1_000;
const READ = 500;

let started: number[];
let fails: boolean;

const read = async (): Promise<void> => {
  started.push(Date.now());
  await new Promise((resolve) => setTimeout(resolve, READ));
  if (fails) throw new Error(`GET ${listClientTasksRoute.path} failed`);
};

const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  started = [];
  fails = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a reloader', () => {
  const rows: readonly [string, (reloader: Reloader) => Promise<void>, readonly number[]][] = [
    ['reads at once when idle and rested', async (r) => r.request(), [0]],
    [
      'waits for the rest of the gap when asked inside it',
      async (r) => {
        r.request();
        await after(READ + 400);
        r.request();
      },
      [0, READ + GAP],
    ],
    [
      'reads once for many requests while it waits',
      async (r) => {
        r.request();
        await after(READ + 400);
        r.request();
        r.request();
        r.request();
      },
      [0, READ + GAP],
    ],
    [
      'follows a read with one more for one request during it',
      async (r) => {
        r.request();
        r.request();
      },
      [0, READ + GAP],
    ],
    [
      'follows a read with only one more for many requests during it',
      async (r) => {
        r.request();
        for (let count = 0; count < 9; count += 1) r.request();
      },
      [0, READ + GAP],
    ],
    [
      'carries on after a read that failed',
      async (r) => {
        fails = true;
        r.request();
        r.request();
      },
      [0, READ + GAP],
    ],
    [
      'rests no longer than the gap after the clock went back',
      async (r) => {
        vi.setSystemTime(3_600_000);
        r.request();
        await after(READ);
        vi.setSystemTime(0);
        r.request();
      },
      [3_600_000, GAP],
    ],
    [
      'reads nothing when stopped while idle',
      async (r) => {
        r.stop();
        r.request();
      },
      [],
    ],
    [
      'drops the waiting read when stopped',
      async (r) => {
        r.request();
        await after(READ + 400);
        r.request();
        r.stop();
      },
      [0],
    ],
    [
      'drops the wanted read when stopped during a read',
      async (r) => {
        r.request();
        r.request();
        r.stop();
        r.request();
      },
      [0],
    ],
  ];

  it.each(rows)('[web-622] %s', async (_name, drive, expected) => {
    const reloader = createReloader({ read, gapMs: GAP });

    await drive(reloader);
    await after(10 * GAP);

    expect(started).toEqual(expected);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a live reload', () => {
  const list = tasksKey('server', 'key');
  const projects = [...boardKey('server', 'key'), 'page', 'project-list'];

  const watching = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const asked = { list: 0, projects: 0 };
    const server = { state: 'old' };
    for (const [name, queryKey] of [
      ['list', list],
      ['projects', projects],
    ] as const) {
      const observer = new QueryObserver(client, {
        queryKey,
        queryFn: async () => {
          asked[name] += 1;
          const seen = server.state;
          await new Promise((resolve) => setTimeout(resolve, READ));
          if (fails) throw new Error('down');
          return { seen };
        },
      });
      observer.subscribe(() => undefined);
    }
    await after(READ);
    return { asked, client, server, live: createLiveReload(client, 'server', 'key') };
  };

  it('[web-624] asks nothing else after a task list read that failed', async () => {
    const { asked, live } = await watching();
    fails = true;

    live.changed();
    await after(10 * GAP);

    expect(asked).toEqual({ list: 2, projects: 1 });
    live.stop();
  });

  it('[web-622] reads once, a gap after a read already in flight, for every change until then', async () => {
    const { asked, client, live } = await watching();
    void client.invalidateQueries({ queryKey: list });
    live.changed();
    await after(READ + GAP / 2);
    live.changed();
    await after(GAP / 2 - 1);
    expect(asked.list).toBe(2);

    await after(1);
    expect(asked.list).toBe(3);
    await after(READ + 10 * GAP);

    expect(asked.list).toBe(3);
    live.stop();
  });

  it('[web-622] reads a change that a read started during the rest does not carry', async () => {
    const { client, server, live } = await watching();
    void client.invalidateQueries({ queryKey: list });
    live.changed();
    await after(READ + GAP - READ / 2);
    void client.invalidateQueries({ queryKey: list });
    await after(READ / 4);
    server.state = 'new';
    live.changed();
    await after(10 * GAP);

    expect(client.getQueryData(list)).toEqual({ seen: 'new' });
    live.stop();
  });

  it('[web-622] still reads when writes start a read during every rest, and lets that read end', async () => {
    const { asked, client, server, live } = await watching();
    const write = () => void client.invalidateQueries({ queryKey: list });
    const betweenWrites = GAP + READ / 2;
    write();
    live.changed();
    for (let count = 0; count < 3; count += 1) {
      await after(betweenWrites);
      write();
    }

    server.state = 'replacing';
    await after(READ / 2);
    const before = 1;
    const written = 4;
    expect(asked.list).toBe(before + written + 1);

    server.state = 'later';
    for (let count = 0; count < 4; count += 1) {
      live.changed();
      await after(READ / 4);
    }

    expect(client.getQueryData(list)).toEqual({ seen: 'replacing' });
    expect(asked.list).toBe(before + written + 1);
    await after(10 * GAP);
    expect(client.getQueryData(list)).toEqual({ seen: 'later' });
    expect(asked.list).toBe(before + written + 2);
    live.stop();
  });

  it('[web-624] reads the machines at most once every gap while the changes keep coming', async () => {
    const { client, server, live } = await watching();
    const machines: number[] = [];
    new QueryObserver(client, {
      queryKey: [...boardKey('server', 'key'), 'page', 'machine-presence'],
      queryFn: async () => {
        machines.push(Date.now());
        await new Promise((resolve) => setTimeout(resolve, READ));
        return {};
      },
    }).subscribe(() => undefined);
    await after(READ);
    machines.length = 0;

    for (let change = 0; change < 60; change += 1) {
      server.state = `change ${change}`;
      live.changed();
      await after(500);
    }

    const gaps = machines.slice(1).map((at, index) => at - machines[index]!);
    expect(gaps.length).toBeGreaterThan(1);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(MACHINES_GAP_MS);
    live.stop();
  });

  it.each([
    ['while it waits for a read in flight', READ / 2],
    ['in the gap after that read', READ + GAP / 2],
  ])('[web-622] starts no read when stopped %s', async (_name, stopAfter) => {
    const { asked, client, live } = await watching();
    const timers = vi.getTimerCount();
    void client.invalidateQueries({ queryKey: list });
    live.changed();
    await after(stopAfter);

    live.stop();
    await after(100 * GAP);

    expect(asked).toEqual({ list: 2, projects: 1 });
    expect(vi.getTimerCount()).toBe(timers);
  });
});
