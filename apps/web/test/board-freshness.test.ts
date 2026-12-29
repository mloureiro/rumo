import { act, screen, waitFor, within } from '@testing-library/react';
import { getClientTaskRoute, listClientTasksRoute } from '@rumo/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BoardWorld, frozenClock } from './board-world.js';
import { renderApp } from './render.js';
import { TaskWorld } from './task-world.js';
import { openTwoServers } from './two-servers.js';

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

const TICK_MS = 100;
const realTurn = setImmediate;

let opening = 0;

const opened = async (): Promise<void> => {
  do await new Promise<void>((resolve) => realTurn(resolve));
  while (opening > 0);
};

// Opening a card is real WebCrypto work, which fake timers do not drive: the clock waits for it, or
// a poll falls on a read that has not ended and is skipped.
const advance = (ms: number) =>
  act(async () => {
    await opened();
    for (let left = ms; left > 0; left -= TICK_MS) {
      await vi.advanceTimersByTimeAsync(Math.min(left, TICK_MS));
      await opened();
    }
  });
const push = () => act(async () => world.push('changed'));
const releaseOldest = () => act(async () => held.shift()?.());
const change = () => {
  world.tasks[0]!.status = 'needs-me';
};

const movedCard = () =>
  waitFor(() =>
    expect(
      within(screen.getByRole('region', { name: /^Needs me/ })).getByText('Ship it'),
    ).toBeInTheDocument(),
  );

const wallClock = () => Date.now();

const open = async (path: string, clock = frozenClock) => {
  vi.stubGlobal('fetch', gated);
  const rendered = renderApp({ path, check: world.check, clock });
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
  opening = 0;
  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'decrypt').mockImplementation(async (...given) => {
    opening += 1;
    try {
      return await decrypt(...given);
    } finally {
      opening -= 1;
    }
  });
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

describe('the time of the last read', () => {
  const shownTime = () => screen.getByTitle(/^Rumo last read the server at /);
  const readAt = () => shownTime().querySelector('time')!;
  const warning = () => screen.queryByText(/Showing the last cards received/);

  const openLive = async (path: string) => {
    const rendered = await open(path, wallClock);
    await waitFor(() => expect(shownTime()).toHaveTextContent(/^Up to date · /));
    return rendered;
  };

  it('[web-625] shows in the header when the server was last read, and moves after a read that brought the same cards', async () => {
    await openLive('/');
    const first = readAt().dateTime;
    const before = lists.length;

    await advance(20_000);

    expect(lists.length).toBeGreaterThan(before);
    expect(Date.parse(readAt().dateTime)).toBeGreaterThan(Date.parse(first));
    expect(shownTime()).toHaveTextContent(/^Up to date · /);
    expect(warning()).not.toBeInTheDocument();
  });

  it('[web-625] warns with the time of the last cards after a refused list, until a read succeeds', async () => {
    await openLive('/');
    const cardsAt = readAt().textContent!;
    world.listStatus = 500;
    await push();
    await advance(1_100);

    await waitFor(() => expect(warning()).toBeInTheDocument());
    expect(warning()).toHaveTextContent(
      `Could not refresh the board. Showing the last cards received, read at ${cardsAt}. Retrying.`,
    );
    expect(shownTime()).toHaveTextContent(`Last read ${cardsAt}`);

    world.listStatus = 200;
    await advance(5_100);

    await waitFor(() => expect(warning()).not.toBeInTheDocument());
    expect(shownTime()).toHaveTextContent(/^Up to date · /);
  });

  it('[web-625] warns once no read has worked for over 30 s, with the stream open', async () => {
    await openLive('/list');
    holding = true;

    await advance(25_000);
    expect(warning()).not.toBeInTheDocument();
    expect(shownTime()).toHaveTextContent(/^Up to date · /);

    await advance(10_000);

    expect(warning()).toBeInTheDocument();
    expect(shownTime()).toHaveTextContent(/^Last read /);
  });

  it('[web-625] counts the 30 s again from the moment a hidden board is shown', async () => {
    await openLive('/');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const changeVisibility = () =>
      act(
        async () => void document.dispatchEvent(new Event('visibilitychange', { bubbles: true })),
      );
    await changeVisibility();
    holding = true;
    await advance(60_000);
    const before = lists.length;

    visibility.mockReturnValue('visible');
    await changeVisibility();
    await advance(5_000);

    expect(lists.length).toBeGreaterThan(before);
    expect(warning()).not.toBeInTheDocument();
    expect(shownTime()).toHaveTextContent(/^Up to date · /);
  });

  it('[web-625] does not count marking proposals seen as a read', async () => {
    world.features = ['proposal-seen'];
    await world.seed({
      id: 'p1',
      title: 'Add a retry budget',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    const { user } = await open('/list?status=proposals', wallClock);
    const button = await screen.findByRole('button', { name: 'Mark all seen' });
    await advance(5_000);
    const before = readAt().dateTime;
    holding = true;

    await user.click(button);

    await waitFor(() => expect(world.seenCalls).toEqual([['p1']]));
    await waitFor(() => expect(screen.queryByText('1 new')).not.toBeInTheDocument());
    expect(readAt().dateTime).toBe(before);
  });

  it('[web-625] shows no time on the settings and on a task', async () => {
    world = new TaskWorld({ session: 'not-required' });
    await world.seed({ id: ID, title: 'Ship it', status: 'todo' });
    const { router } = await openLive('/');

    for (const path of ['/settings/theme', `/tasks/${ID}`]) {
      await act(async () => void (await router.navigate(path)));
      await advance(100);
      expect(screen.queryByTitle(/^Rumo last read the server at /)).not.toBeInTheDocument();
    }
  });

  it('[web-625] names the server that cannot be refreshed and shows the older time of the two', async () => {
    const { a, b } = await openTwoServers(
      '/',
      { id: 'b1', title: 'On B', status: 'todo' },
      undefined,
      wallClock,
    );
    expect(await screen.findByText('On B')).toBeInTheDocument();
    await advance(2_000);
    b.failing.add('task-list');
    await act(async () => b.push('changed'));
    await advance(1_100);
    await waitFor(() => expect(warning()).toBeInTheDocument());
    await advance(20_000);
    const older = readAt().dateTime;
    const answeredByA = a.taskLists.length;

    await advance(20_000);

    expect(a.taskLists.length).toBeGreaterThan(answeredByA);
    expect(readAt().dateTime).toBe(older);
    expect(shownTime()).toHaveTextContent(`Last read ${readAt().textContent}`);
    expect(warning()).toHaveTextContent(
      `Could not refresh the tasks of Server B. Showing the last cards received, read at ${readAt().textContent}. Retrying.`,
    );
    expect(screen.getAllByText(/Showing the last cards received/)).toHaveLength(1);
  });
});
