import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBrowserRegistry, type ConnectionCheck } from '../src/servers/index.js';
import { BoardWorld, frozenClock } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { PAGE_ORIGIN, alreadyUnlocked, renderApp } from './render.js';

const B_ORIGIN = 'https://b.example';
const TASK = '99999999-9999-4999-8999-999999999991';
const QUIET_MS = 400;

afterEach(() => {
  vi.unstubAllGlobals();
});

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const projectsWorld = async (): Promise<ProjectsWorld> => {
  const world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  await world.seed({ id: TASK, title: 'Home chore', status: 'todo' });
  return world;
};

const listsOf = (world: BoardWorld): number =>
  world instanceof ProjectsWorld ? world.taskLists.length : world.listQueries.length;

const settled = async (world: BoardWorld): Promise<void> => {
  await waitFor(() => expect(world.eventStreamsOpened).toBeGreaterThan(0));
  await waitFor(() => expect(listsOf(world)).toBeGreaterThan(0));
  await pause(QUIET_MS);
};

const requestsAfterEvent = async (world: BoardWorld): Promise<number> => {
  const before = listsOf(world);
  world.push('changed');
  await waitFor(() => expect(listsOf(world)).toBeGreaterThan(before));
  await pause(QUIET_MS);
  return listsOf(world) - before;
};

describe('one change event, one fetch', () => {
  it('fetches the task list once on the board', async () => {
    const world = await projectsWorld();
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ check: world.check, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await settled(world);
    expect(await requestsAfterEvent(world)).toBe(1);
  });

  it('fetches the task list once on a task page', async () => {
    const world = await projectsWorld();
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: `/tasks/${TASK}`, check: world.check, clock: frozenClock });
    await settled(world);
    expect(await requestsAfterEvent(world)).toBe(1);
  });

  it('fetches the task list once with the project menu open', async () => {
    const world = await projectsWorld();
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ check: world.check, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /^Project: / }));
    const menu = await screen.findByRole('menu');
    expect(await within(menu).findByRole('menuitem', { name: /^Alpha/ })).toBeInTheDocument();
    await settled(world);
    expect(await requestsAfterEvent(world)).toBe(1);
  });

  it('fetches each server once when several are shown', async () => {
    const a = await projectsWorld();
    const b = new BoardWorld({ session: 'not-required' });
    await b.seed({ id: 'b1', title: 'B chore', status: 'todo' });
    const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
    if (!added.ok) throw new Error('the server was not added');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL, init?: RequestInit) =>
        (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? b : a).fetch(input, init),
      ),
    );
    const check: ConnectionCheck = async (server, transport) =>
      (server.id === added.entry.id ? b : a).check(server, transport);
    renderApp({ registry, check, inspectKeys: alreadyUnlocked, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await settled(a);
    await settled(b);
    const [fromA, fromB] = await Promise.all([requestsAfterEvent(a), requestsAfterEvent(b)]);
    expect(fromA).toBe(1);
    expect(fromB).toBe(1);
  });

  it('[web-082] refreshes a server the filter excludes, once, while its group of the project menu is open', async () => {
    const a = await projectsWorld();
    const b = new ProjectsWorld({ session: 'not-required' });
    b.features = ['projects'];
    await b.seedProjects([
      { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
      { id: PROJECT_BRAVO, name: 'Bravo', icon: null, isDefault: false },
    ]);
    await b.seed({ id: 'b1', title: 'B chore', status: 'todo' });
    const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
    if (!added.ok) throw new Error('the server was not added');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL, init?: RequestInit) =>
        (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? b : a).fetch(input, init),
      ),
    );
    const check: ConnectionCheck = async (server, transport) =>
      (server.id === added.entry.id ? b : a).check(server, transport);
    const { user } = renderApp({
      registry,
      check,
      inspectKeys: alreadyUnlocked,
      clock: frozenClock,
    });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await user.click(await screen.findByRole('combobox', { name: /^Server: / }));
    await user.click(await screen.findByRole('option', { name: 'localhost' }));
    await waitFor(() => expect(screen.queryByText('B chore')).toBeNull());
    await user.click(await screen.findByRole('button', { name: /^Project: / }));
    const menu = await screen.findByRole('menu');
    const groupB = await within(menu).findByRole('group', { name: 'Server B' });
    expect(await within(groupB).findByRole('menuitem', { name: /^Bravo/ })).toBeInTheDocument();
    await settled(b);
    const listsBefore = b.projectLists;
    expect(await requestsAfterEvent(b)).toBe(1);
    expect(b.projectLists).toBeGreaterThan(listsBefore);
  });

  it('[web-082] shows a project renamed on Settings in the pill and the open dropdown without a reload', async () => {
    const world = await projectsWorld();
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ check: world.check, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: /^Alpha/ }));
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    await user.click(await screen.findByRole('link', { name: /^Projects/ }));
    await user.click(await screen.findByRole('button', { name: 'Rename Alpha' }));
    const field = await screen.findByRole('textbox', { name: 'Name' });
    await user.clear(field);
    await user.type(field, 'Alpha prime');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('button', { name: 'Rename Alpha prime' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Project: Alpha prime' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Rumo, board' }));
    await user.click(await screen.findByRole('button', { name: 'Project: Alpha prime' }));
    const menu = await screen.findByRole('menu');
    expect(await within(menu).findByRole('menuitem', { name: /^Alpha prime/ })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /^Alpha( \d+ open tasks?)?$/ })).toBeNull();
  });
});
