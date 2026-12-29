import { act, screen, waitFor, within } from '@testing-library/react';
import { getClientTaskRoute, listClientTasksRoute } from '@rumo/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BoardWorld, frozenClock } from './board-world.js';
import { renderApp } from './render.js';
import { TaskWorld } from './task-world.js';

const ID = 't1';

let world: BoardWorld;
let holding: boolean;
let held: (() => void)[];
let lists: AbortSignal[];

const isTaskList = (input: string | URL, init?: RequestInit): boolean => {
  const url = new URL(String(input), 'http://localhost');
  return (
    (init?.method ?? 'GET') === 'GET' &&
    url.pathname === listClientTasksRoute.path &&
    url.searchParams.get('closed') !== 'true'
  );
};

const gated = async (input: string | URL, init?: RequestInit): Promise<Response> => {
  const listed = isTaskList(input, init);
  if (listed && init?.signal) lists.push(init.signal);
  // The server reads its tasks when it is asked, so a held answer carries the state of that moment.
  const answer = world.fetch(input, init);
  if (listed && holding) await new Promise<void>((resolve) => held.push(resolve));
  return answer;
};

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const push = () => act(async () => world.push('changed'));
const releaseOldest = () => act(async () => held.shift()?.());
const change = () => {
  world.tasks[0]!.status = 'needs-me';
};

// Opening a card is real WebCrypto work, which fake timers do not drive: wait for what it shows.
const movedCard = () =>
  waitFor(() =>
    expect(
      within(screen.getByRole('region', { name: /^Needs me/ })).getByText('Ship it'),
    ).toBeInTheDocument(),
  );

const open = async (path: string) => {
  vi.stubGlobal('fetch', gated);
  const rendered = renderApp({ path, check: world.check, clock: frozenClock });
  await waitFor(() => expect(lists.length).toBeGreaterThan(0));
  await advance(2_000);
  return rendered;
};

const openBoard = async () => {
  const rendered = await open('/');
  expect(await screen.findByText('Ship it')).toBeInTheDocument();
  return rendered;
};

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  world = new BoardWorld({ session: 'not-required' });
  await world.seed({ id: ID, title: 'Ship it', status: 'todo' });
  holding = false;
  held = [];
  lists = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a board that keeps itself fresh', () => {
  it('[web-622] ends a slow list read under a burst of changes and follows it with exactly one more', async () => {
    await openBoard();
    holding = true;
    const before = lists.length;
    await push();
    await advance(100);
    expect(lists.length - before).toBe(1);

    change();
    for (let count = 0; count < 20; count += 1) await push();
    await advance(100);

    expect(lists.length - before).toBe(1);
    expect(lists.slice(before).filter((signal) => signal.aborted)).toEqual([]);

    await releaseOldest();
    await advance(1_100);
    await waitFor(() => expect(lists.length - before).toBe(2));

    for (let count = 0; count < 20; count += 1) {
      await push();
      await advance(100);
    }
    expect(lists.length - before).toBe(2);
    expect(lists[before + 1]!.aborted).toBe(false);
    await releaseOldest();

    await movedCard();
  });

  it('[web-622] follows a poll that started before a change with one more read', async () => {
    await openBoard();
    holding = true;
    const before = lists.length;
    await advance(15_000);
    expect(lists.length - before).toBe(1);

    change();
    await push();
    await advance(100);
    expect(lists.length - before).toBe(1);

    await releaseOldest();
    await advance(1_100);
    await waitFor(() => expect(lists.length - before).toBe(2));
    await releaseOldest();

    await movedCard();
  });

  it('[web-622] reads once for one change with two owners of a server, one mounted later', async () => {
    const { router } = await openBoard();
    await push();
    await advance(100);
    await act(async () => void (await router.navigate('/setup')));
    await advance(100);
    const before = lists.length;

    await push();
    await advance(3_000);

    expect(lists.length - before).toBe(1);
  });

  it('[web-623] repairs itself by the safety poll when the open stream says nothing', async () => {
    await openBoard();
    const before = lists.length;
    change();

    await advance(16_000);

    expect(lists.length - before).toBe(1);
    await movedCard();
    expect(world.eventStreamsOpened).toBe(1);
  });

  it('[web-623] asks a failed list read again after 5 s while the stream is open', async () => {
    await openBoard();
    world.listStatus = 500;
    await push();
    await advance(100);
    expect(await screen.findByText(/Showing the last cards received/)).toBeInTheDocument();

    world.listStatus = 200;
    change();
    const before = lists.length;
    await advance(4_000);
    expect(lists.length).toBe(before);
    await advance(1_100);

    expect(lists.length - before).toBe(1);
    await movedCard();
  });

  it('[web-623] reads the open task by the safety poll when the open stream says nothing', async () => {
    world = new TaskWorld({ session: 'not-required' });
    await world.seed({ id: ID, title: 'Ship it', status: 'todo' });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: `/tasks/${ID}`, check: world.check, clock: frozenClock });
    expect(await screen.findByRole('heading', { name: 'Ship it' })).toBeInTheDocument();
    await advance(2_000);
    const before = world.callsTo(getClientTaskRoute.path).length;

    await advance(16_000);

    expect(world.callsTo(getClientTaskRoute.path).length - before).toBe(1);
    expect(world.eventStreamsOpened).toBe(1);
  });

  it('[web-623] reads the list at once when a hidden page is shown again', async () => {
    await openBoard();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => void window.dispatchEvent(new Event('visibilitychange')));
    change();
    const before = lists.length;
    await advance(30_000);
    expect(lists.length).toBe(before);

    visibility.mockReturnValue('visible');
    await act(async () => void window.dispatchEvent(new Event('visibilitychange')));
    await advance(10);

    expect(lists.length - before).toBe(1);
    await movedCard();
  });
});
