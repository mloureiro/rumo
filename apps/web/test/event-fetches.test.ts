import { act, screen, waitFor, within } from '@testing-library/react';
import {
  clientEventsRoute,
  clientTranscriptContextRoute,
  clientTranscriptEventsRoute,
  clientTranscriptRunsRoute,
  getClientSettingsRoute,
  getClientTaskRoute,
  listClientDirectoriesRoute,
  listClientEpicsRoute,
  listClientMachinesRoute,
  listClientProjectsRoute,
  listClientTasksRoute,
} from '@rumo/contract';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBrowserRegistry, type ConnectionCheck } from '../src/servers/index.js';
import { REFERENCE_GAP_MS, RELOAD_GAP_MS } from '../src/tasks/live-reload.js';
import { BoardWorld, frozenClock } from './board-world.js';
import { openSettings } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { PAGE_ORIGIN, alreadyUnlocked, renderApp } from './render.js';
import { chooseProject, chooseServer, openScope, rowNamed } from './scope.js';

const B_ORIGIN = 'https://b.example';
const TASK = '99999999-9999-4999-8999-999999999991';
const QUIET_MS = 400;

afterEach(() => {
  vi.useRealTimers();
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

  it('fetches the task list once with the scope menu open', async () => {
    const world = await projectsWorld();
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ check: world.check, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    const menu = await openScope(user);
    expect(
      await within(menu).findByRole('button', { name: rowNamed('Alpha') }),
    ).toBeInTheDocument();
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

  it('[web-082] refreshes a server the filter excludes, once, while its group of the scope menu is open', async () => {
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
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = renderApp({
      registry,
      check,
      inspectKeys: alreadyUnlocked,
      clock: frozenClock,
    });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await chooseServer(user, 'localhost');
    await waitFor(() => expect(screen.queryByText('B chore')).toBeNull());
    const menu = await openScope(user);
    const groupB = await within(menu).findByRole('group', { name: 'Server B' });
    expect(
      await within(groupB).findByRole('button', { name: rowNamed('Bravo') }),
    ).toBeInTheDocument();
    await settled(b);
    // Past the rest that the read at the stream's opening starts.
    await advance(REFERENCE_GAP_MS + RELOAD_GAP_MS);
    const listsBefore = b.projectLists;
    expect(await requestsAfterEvent(b)).toBe(1);
    // A slow load ends the earlier read late, so the gap after it can still be running.
    await advance(REFERENCE_GAP_MS);
    await waitFor(() => expect(b.projectLists).toBeGreaterThan(listsBefore));
  });

  it('[web-082] shows a project renamed on Settings in the pill and the open menu without a reload', async () => {
    const world = await projectsWorld();
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ check: world.check, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await chooseProject(user, 'Alpha');
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    await openSettings(user, 'Projects');
    await user.click(await screen.findByRole('button', { name: 'Rename Alpha' }));
    const field = await screen.findByRole('textbox', { name: 'Name' });
    await user.clear(field);
    await user.type(field, 'Alpha prime');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('button', { name: 'Rename Alpha prime' })).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha prime' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Rumo, board' }));
    const menu = await openScope(user);
    expect(
      await within(menu).findByRole('button', { name: rowNamed('Alpha prime') }),
    ).toBeInTheDocument();
    expect(within(menu).queryByRole('button', { name: rowNamed('Alpha') })).toBeNull();
  });
});

const REFERENCES_AT_LEAST = [
  listClientProjectsRoute.path,
  listClientMachinesRoute.path,
  listClientEpicsRoute.path,
  listClientDirectoriesRoute.path,
  getClientSettingsRoute.path,
];
const TASK_READS: readonly string[] = [
  listClientTasksRoute.path,
  getClientTaskRoute.path,
  clientTranscriptRunsRoute.path,
  clientTranscriptEventsRoute.path,
  clientTranscriptContextRoute.path,
];

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

const pathsOf = (world: ProjectsWorld, from: number): string[] =>
  world.calls.slice(from).map((call) => call.path);

const timesIn = (paths: readonly string[], path: string): number =>
  paths.filter((asked) => asked === path).length;

const openTaskPage = async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const world = await projectsWorld();
  world.features = ['projects', 'epics', 'directories', 'link-rules', 'settings-document'];
  vi.stubGlobal('fetch', world.fetch);
  renderApp({ path: `/tasks/${TASK}`, check: world.check, clock: frozenClock });
  expect(await screen.findByRole('heading', { name: 'Home chore' })).toBeInTheDocument();
  await waitFor(() => expect(world.eventStreamsOpened).toBe(1));
  // Past the rest that the read at the stream's opening starts.
  await advance(REFERENCE_GAP_MS + 1_000);
  const references = [
    ...new Set(pathsOf(world, 0).filter((path) => !TASK_READS.includes(path))),
  ].filter((path) => path !== clientEventsRoute.path);
  expect(references).toEqual(expect.arrayContaining(REFERENCES_AT_LEAST));
  return { world, references };
};

describe('a change reads what changed', () => {
  it('[web-624] reads the task list and the machines for a task change, and no other reference route', async () => {
    const { world, references } = await openTaskPage();
    world.tasks[0]!.status = 'needs-me';
    const from = world.calls.length;

    await act(async () => world.push('changed'));
    await waitFor(() => expect(timesIn(pathsOf(world, from), getClientTaskRoute.path)).toBe(1));
    await advance(2_000);

    const asked = pathsOf(world, from);
    expect(timesIn(asked, listClientTasksRoute.path)).toBe(1);
    expect(asked.filter((path) => references.includes(path))).toEqual([
      listClientMachinesRoute.path,
    ]);
  });

  it.each([
    ['one change', 1],
    ['ten changes in a second', 10],
  ])(
    '[web-624] asks each reference route once after %s that left the task list identical',
    async (_name, changes) => {
      const { world, references } = await openTaskPage();
      const from = world.calls.length;

      for (let count = 0; count < changes; count += 1) {
        await act(async () => world.push('changed'));
        await advance(100);
      }
      await waitFor(() =>
        expect(references.filter((path) => timesIn(pathsOf(world, from), path) === 0)).toEqual([]),
      );
      await advance(2_000);

      const asked = pathsOf(world, from);
      expect(references.map((path) => [path, timesIn(asked, path)])).toEqual(
        references.map((path) => [path, 1]),
      );
    },
  );

  it('[web-624] shows a project renamed with a task change after the 60 s poll', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const world = await projectsWorld();
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ check: world.check, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await chooseProject(user, 'Alpha');
    await advance(REFERENCE_GAP_MS + 1_000);

    world.tasks[0]!.status = 'needs-me';
    world.rows = world.rows.map((row) =>
      row.id === PROJECT_ALPHA ? { ...row, name: 'Alpha prime' } : row,
    );
    await act(async () => world.push('changed'));
    await advance(20_000);
    expect(screen.getByRole('button', { name: 'Scope: localhost, Alpha' })).toBeInTheDocument();
    await advance(45_000);

    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha prime' }),
    ).toBeInTheDocument();
  });

  it('[web-624] asks for the projects once and the machines twice when the board loads', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const world = await projectsWorld();
    world.features = ['projects', 'machine-presence'];
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ check: world.check, clock: frozenClock });
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    await advance(3_000);

    const asked = pathsOf(world, 0);
    expect(timesIn(asked, listClientProjectsRoute.path)).toBe(1);
    expect(timesIn(asked, listClientMachinesRoute.path)).toBe(2);
  });
});
