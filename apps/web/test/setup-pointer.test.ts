import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setupSkipStore } from '../src/storage/index.js';
import { frozenClock, isoAt, minutes } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { DIRECTORY_REPO, PROJECT_HOME } from './task-world.js';

let world: PagesWorld;

const render = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ check: world.check, clock: frozenClock });
};

const pointer = () => screen.findByText(/Set-up is not finished/);

const skipGuide = async (user: UserEvent): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: 'Skip set-up' }));
};

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'project-directories', 'machine-presence'];
  world.onlineWithinSeconds = 270;
  world.projects = [{ id: PROJECT_HOME, name: 'Home' }];
});

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('the set-up pointer on the board', () => {
  it('[web-263] names the missing machine above the empty board and links to the set-up', async () => {
    const { user } = render();
    await skipGuide(user);

    const line = within((await pointer()).closest('.rumo-notice') as HTMLElement);
    expect(line.getByText(/no machine has connected yet/)).toBeInTheDocument();
    expect(line.getByRole('link', { name: 'Continue set-up' })).toHaveAttribute('href', '/setup');
    expect(await screen.findByRole('heading', { name: 'No tasks yet' })).toBeInTheDocument();
  });

  it('[web-263] keeps naming a machine that was added and never seen', async () => {
    world.machines = [{ name: 'build-1', clientStatus: 'unknown' }];
    const { user } = render();
    await skipGuide(user);

    expect(await pointer()).toHaveTextContent('no machine has connected yet');
  });

  it('[web-263] names the missing folder once a machine has been seen', async () => {
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) }];
    const { user } = render();
    await skipGuide(user);

    expect(await pointer()).toHaveTextContent('no project has a folder yet');
  });

  it('[web-263] names the unfinished first task above a board that has tasks', async () => {
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) }];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' }];
    await world.seed({ id: 't1', title: 'Say hi', status: 'todo' });
    render();

    expect(await pointer()).toHaveTextContent('the first task has not finished yet');
    expect(await screen.findByRole('link', { name: 'Say hi' })).toBeInTheDocument();
  });

  it('[web-265] stays quiet once every step is done', async () => {
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) }];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' }];
    await world.seed({ id: 't1', title: 'Finished', status: 'done' });
    render();

    expect(await screen.findByRole('link', { name: 'Finished' })).toBeInTheDocument();
    await waitFor(() => expect(world.directoryQueries.length).toBeGreaterThan(0));
    expect(screen.queryByText(/Set-up is not finished/)).not.toBeInTheDocument();
  });

  it('[web-265] still points at a missing machine on a board where a task has finished', async () => {
    await world.seed({ id: 't1', title: 'Finished', status: 'done' });
    render();

    expect(await pointer()).toHaveTextContent('no machine has connected yet');
  });

  it('[web-265] counts a closed task as a finished first task', async () => {
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) }];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' }];
    const closed = await world.seed({ id: 't1', title: 'Closed one', status: 'backlog' });
    closed.closed = true;
    render();

    await screen.findByRole('heading', { name: 'No tasks yet' });
    await waitFor(() =>
      expect(world.taskLists.some((query) => query.includes('closed=true'))).toBe(true),
    );
    expect(screen.queryByText(/Set-up is not finished/)).not.toBeInTheDocument();
  });
});

describe('the set-up skip flag', () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  it('[web-263] lives in the browser session, per server, and never in local storage', () => {
    setupSkipStore('a').write(true);

    expect(setupSkipStore('a').read()).toBe(true);
    expect(setupSkipStore('b').read()).toBe(false);
    expect(localStorage.length).toBe(0);

    setupSkipStore('a').write(false);
    expect(setupSkipStore('a').read()).toBe(false);
  });
});
