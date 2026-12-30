import { act, screen, waitFor, within } from '@testing-library/react';
import {
  clientTranscriptEventsRoute,
  clientTranscriptRunsRoute,
  getClientTaskRoute,
  listClientDirectoriesRoute,
  listClientTasksRoute,
} from '@rumo/contract';
import { onlineManager } from '@tanstack/react-query';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appRoutes } from '../src/app/index.js';
import { READ_TIMEOUT_MS } from '../src/auth/api.js';
import { RELOAD_GAP_MS } from '../src/tasks/live-reload.js';
import { POLL_MS } from '../src/tasks/task-list.js';
import { frozenClock } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';
import { TaskWorld } from './task-world.js';
import { openTwoServers } from './two-servers.js';

const ID = 't1';
const CLOSED = `${listClientTasksRoute.path}?closed`;
const BOARD_WORDS = 'The tasks could not be loaded.';
const TASK_WORDS = 'Could not load the task. The server could not finish the request.';

type Mode = 'fail' | 'hold' | 'ok';

let world: TaskWorld;
let modes: Map<string, Mode>;
let held: (() => void)[];
let asked: string[];
let signals: Map<string, AbortSignal>;

const down = (): Response =>
  new Response(JSON.stringify({ error: { code: 'internal', message: 'down' } }), {
    status: 500,
    headers: { 'content-type': 'application/json' },
  });

const gated = async (input: string | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input), 'http://localhost');
  const path = url.searchParams.get('closed') === 'true' ? `${url.pathname}?closed` : url.pathname;
  const mode = modes.get(path) ?? 'ok';
  asked.push(path);
  if (init?.signal) signals.set(path, init.signal);
  if (mode === 'fail') return down();
  if (mode === 'hold') {
    await new Promise<void>((resolve) => held.push(resolve));
    modes.set(path, 'ok');
  }
  return world.fetch(input, init);
};

const timesAsked = (path: string): number => asked.filter((entry) => entry === path).length;
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const release = () => act(async () => held.splice(0).forEach((resolve) => resolve()));
const shapes = (): number => document.querySelectorAll('.rumo-loading').length;

const open = (path: string) => {
  vi.stubGlobal('fetch', gated);
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  return renderApp({ router, check: world.check, clock: frozenClock });
};

const retryInFlight = async (path: string): Promise<void> => {
  const before = timesAsked(path);
  modes.set(path, 'hold');
  await advance(POLL_MS);
  expect(timesAsked(path)).toBeGreaterThan(before);
  expect(shapes()).toBe(0);
  expect(screen.queryByText('Loading…')).toBeNull();
};

const failFirstLoad = async (words: string): Promise<HTMLElement> => {
  const notice = (await screen.findByText(words, {}, { timeout: 8_000 })).closest(
    '.rumo-notice',
  ) as HTMLElement;
  expect(shapes()).toBe(0);
  expect(screen.queryByText('Loading…')).toBeNull();
  return notice;
};

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  media.phone = false;
  world = new TaskWorld({ session: 'not-required' });
  await world.seed({ id: ID, title: 'Ship it', status: 'todo' });
  modes = new Map();
  held = [];
  asked = [];
  signals = new Map();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a first load of the tasks that failed', () => {
  it.each([
    ['board', '/'],
    ['List', '/list?status=todo'],
  ])(
    '[web-618] on the %s stays through a retry, with no shape and no count, until tasks arrive',
    async (_name, path) => {
      modes.set(listClientTasksRoute.path, 'fail');
      open(path);
      const notice = await failFirstLoad(BOARD_WORDS);
      expect(within(notice).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(notice).toHaveTextContent('The server could not finish the request.');
      expect(document.querySelector('.rumo-empty-box')).toBeNull();
      expect(screen.queryByText(/Showing the last cards/)).toBeNull();

      await retryInFlight(listClientTasksRoute.path);

      expect(notice).toBeInTheDocument();
      expect(notice).toHaveTextContent(BOARD_WORDS);

      await release();

      expect(await screen.findByText('Ship it')).toBeInTheDocument();
      expect(screen.queryByText(BOARD_WORDS)).toBeNull();

      modes.set(listClientTasksRoute.path, 'fail');
      await act(async () => world.push('changed'));

      expect(await screen.findByText(/Showing the last cards received/)).toBeInTheDocument();
      expect(screen.queryByText(BOARD_WORDS)).toBeNull();
    },
  );

  it('[web-618] the board shows no column until Try again brings the tasks', async () => {
    modes.set(listClientTasksRoute.path, 'fail');
    const { user } = open('/');
    const notice = await failFirstLoad(BOARD_WORDS);
    expect(screen.queryByRole('region', { name: /^(Todo|Running|Done|Needs me)/ })).toBeNull();

    modes.delete(listClientTasksRoute.path);
    await user.click(within(notice).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('region', { name: 'Todo 1' })).toBeInTheDocument();
    expect(screen.queryByText(BOARD_WORDS)).toBeNull();
  });

  it('[web-481] does not say on the List that nothing needs you', async () => {
    modes.set(listClientTasksRoute.path, 'fail');
    open('/list?status=needs-me');

    await failFirstLoad(BOARD_WORDS);

    expect(screen.queryByRole('region', { name: /^Needs me/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Nothing needs you.' })).toBeNull();
  });

  it('[web-696] the List says it once, with no group and no count, and one Try again loads the closed tasks too', async () => {
    await world.seed({ id: 't9', title: 'Shut', status: 'done', overrides: { closed: true } });
    modes.set(listClientTasksRoute.path, 'fail');
    modes.set(CLOSED, 'fail');
    const { user } = open('/list');
    await failFirstLoad(BOARD_WORDS);
    await waitFor(() => expect(timesAsked(CLOSED)).toBeGreaterThan(1));
    await advance(8_000);

    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    expect(screen.queryByText('The closed tasks could not be loaded.')).toBeNull();
    expect(document.querySelector('.rumo-list-group')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();

    modes.clear();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('region', { name: 'Todo 1' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Closed 1' })).toBeInTheDocument();
  });

  it('[web-696] the List shows no count beside closed tasks that could not be loaded', async () => {
    modes.set(CLOSED, 'fail');
    open('/list?status=closed');

    await screen.findByText('The closed tasks could not be loaded.', {}, { timeout: 8_000 });

    expect(screen.getByRole('region', { name: 'Closed' })).toBeInTheDocument();
  });

  it('[web-618] names the server that failed and keeps the cards of the other', async () => {
    await openTwoServers('/', { id: 'b1', title: 'On B', status: 'todo' }, async (_a, b) => {
      b.failing.add('task-list');
    });

    expect(
      await screen.findByText('The tasks of Server B could not be loaded.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('On A')).toBeInTheDocument();
    expect(screen.queryByText(/Showing the last cards/)).toBeNull();
  });

  it('[web-618] keeps the shapes for a server still loading while another has failed', async () => {
    await openTwoServers('/', { id: 'b1', title: 'On B', status: 'todo' }, async (a, b) => {
      b.failing.add('task-list');
      const fetch = a.fetch;
      Object.assign(a, {
        fetch: async (input: string | URL, init?: RequestInit) => {
          if (String(input).includes(listClientTasksRoute.path)) {
            await new Promise(() => undefined);
          }
          return fetch(input, init);
        },
      });
    });

    expect(
      await screen.findByText('The tasks of Server B could not be loaded.'),
    ).toBeInTheDocument();
    expect(document.querySelector('.rumo-loading[data-shape="board"]')).not.toBeNull();
    expect(screen.getAllByText('Loading…')).toHaveLength(1);
  });
});

describe('the set-up while a failed read is asked again', () => {
  beforeEach(async () => {
    world = new PagesWorld({ session: 'not-required' });
    world.features = ['projects', 'directories', 'project-directories'];
    await world.seed({ id: ID, title: 'Ship it', status: 'todo' });
  });

  it.each([
    ['directories', listClientDirectoriesRoute.path],
    ['closed tasks', CLOSED],
  ])(
    '[web-618] keeps the card, with no shape, while the %s are asked for again',
    async (_name, route) => {
      modes.set(route, 'fail');
      open('/');
      expect(await screen.findByText('Ship it', {}, { timeout: 8_000 })).toBeInTheDocument();
      await waitFor(() => expect(shapes()).toBe(0));
      const before = timesAsked(route);
      modes.set(route, 'hold');

      await act(async () => {
        onlineManager.setOnline(false);
        onlineManager.setOnline(true);
      });
      await waitFor(() => expect(timesAsked(route)).toBeGreaterThan(before));

      expect(screen.getByText('Ship it')).toBeInTheDocument();
      expect(shapes()).toBe(0);
      await release();
    },
  );
});

describe('a first load of a task that failed', () => {
  beforeEach(async () => {
    await world.seed({ id: 't2', title: 'Another', status: 'todo' });
  });

  it('[web-618] stays through a retry until the task arrives, and another task starts clean', async () => {
    modes.set(getClientTaskRoute.path, 'fail');
    const { router } = open(`/tasks/${ID}`);
    const notice = await failFirstLoad(TASK_WORDS);

    await retryInFlight(getClientTaskRoute.path);

    expect(notice).toBeInTheDocument();
    expect(notice).toHaveTextContent(TASK_WORDS);

    await release();

    expect(await screen.findByRole('heading', { name: /Ship it/ })).toBeInTheDocument();

    modes.set(getClientTaskRoute.path, 'hold');
    await act(() => router.navigate('/tasks/t2'));

    expect(screen.queryByText(TASK_WORDS)).toBeNull();
    expect(shapes()).toBe(1);
  });

  it('[web-618] keeps saying a task is not found while it asks again', async () => {
    // A missing task is only asked for again while the event stream is down.
    world.eventsStatus = 500;
    open('/tasks/missing');
    await screen.findByText('Task not found', {}, { timeout: 8_000 });

    await retryInFlight(getClientTaskRoute.path);

    expect(screen.getByRole('alert')).toHaveTextContent('Task not found');
  });

  it('[web-618] does not ask again for a task that was not found, with the stream open', async () => {
    open('/tasks/missing');
    await screen.findByText('Task not found', {}, { timeout: 8_000 });
    // Past the one read that the stream's opening queues behind the first load.
    await advance(RELOAD_GAP_MS * 2);
    const before = timesAsked(getClientTaskRoute.path);

    await advance(POLL_MS * 2);

    expect(timesAsked(getClientTaskRoute.path)).toBe(before);
  });

  it('[web-618] stays in the panel of an open List row through a retry', async () => {
    await world.seed({ id: 'asks', title: 'Answer me', status: 'needs-me' });
    modes.set(getClientTaskRoute.path, 'fail');
    const { user } = open('/list?status=needs-me');
    const row = await screen.findByRole('listitem', { name: 'Answer me' });
    await user.click(within(row).getByRole('button', { name: 'Reply' }));
    const notice = await failFirstLoad(TASK_WORDS);

    await retryInFlight(getClientTaskRoute.path);

    expect(notice).toBeInTheDocument();

    await release();

    expect(await screen.findByRole('textbox', { name: 'Reply' })).toBeInTheDocument();
    expect(screen.queryByText(TASK_WORDS)).toBeNull();
  });

  it.each([
    ['the runs', clientTranscriptRunsRoute.path, 'The runs could not be loaded.'],
    ['a run', clientTranscriptEventsRoute.path, 'The run could not be loaded.'],
  ])('[web-618] of %s stays through a retry until it arrives', async (_name, route, words) => {
    world.eventsStatus = 200;
    world.features = ['transcripts'];
    await world.seedRun(ID, 'run-only-00001', []);
    modes.set(route, 'fail');
    open(`/tasks/${ID}?tab=runs`);
    const sentence = await screen.findByText(words);
    expect(shapes()).toBe(0);
    modes.set(route, 'hold');
    const before = timesAsked(route);

    await advance(POLL_MS);
    expect(timesAsked(route)).toBeGreaterThan(before);

    expect(sentence).toBeInTheDocument();
    expect(shapes()).toBe(0);

    await release();

    await waitFor(() => expect(screen.queryByText(words)).toBeNull());
  });
});

describe('a read of the server', () => {
  it('[web-626] that is never answered ends, and the next poll brings the cards', async () => {
    world.eventsStatus = 500;
    modes.set(listClientTasksRoute.path, 'hold');
    open('/');
    await waitFor(() => expect(timesAsked(listClientTasksRoute.path)).toBe(1));

    await advance(READ_TIMEOUT_MS);

    expect(await screen.findByText(BOARD_WORDS)).toBeInTheDocument();
    expect(signals.get(listClientTasksRoute.path)?.aborted).toBe(true);

    modes.delete(listClientTasksRoute.path);
    await advance(POLL_MS);

    expect(await screen.findByText('Ship it')).toBeInTheDocument();
    expect(screen.queryByText(BOARD_WORDS)).toBeNull();
  });

  it('[web-620] is aborted when its screen is left, and coming back loads it', async () => {
    modes.set(getClientTaskRoute.path, 'hold');
    const { router } = open(`/tasks/${ID}`);
    await waitFor(() => expect(timesAsked(getClientTaskRoute.path)).toBe(1));
    const first = signals.get(getClientTaskRoute.path);
    expect(first?.aborted).toBe(false);

    await act(() => router.navigate('/'));

    expect(first?.aborted).toBe(true);

    modes.delete(getClientTaskRoute.path);
    await act(() => router.navigate(`/tasks/${ID}`));

    expect(await screen.findByRole('heading', { name: /Ship it/ })).toBeInTheDocument();
  });

  it('[web-621] is made while the browser reports no network', async () => {
    onlineManager.setOnline(false);
    try {
      open('/');

      expect(await screen.findByText('Ship it')).toBeInTheDocument();
    } finally {
      onlineManager.setOnline(true);
    }
  });
});
