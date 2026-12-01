import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { countNav } from '../src/components/nav-counts.js';
import type { BoardCard } from '../src/routes/board/card-model.js';
import { createBrowserRegistry, type ConnectionCheck } from '../src/servers/index.js';
import { BoardWorld, frozenClock } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { PAGE_ORIGIN, alreadyUnlocked, renderApp } from './render.js';
import { media } from './setup.js';

const B_ORIGIN = 'https://b.example';

afterEach(() => {
  vi.unstubAllGlobals();
});

const worldWithTasks = async (): Promise<ProjectsWorld> => {
  const world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  await world.seed({ id: 'n1', title: 'Home needs me', status: 'needs-me' });
  await world.seed({
    id: 'n2',
    title: 'Alpha needs me',
    status: 'needs-me',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: 'n3',
    title: 'Alpha needs me too',
    status: 'needs-me',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: 'p1',
    title: 'Home proposal',
    status: 'backlog',
    overrides: { proposed: true },
  });
  await world.seed({
    id: 'p2',
    title: 'Alpha proposal',
    status: 'backlog',
    overrides: { proposed: true, projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: 'p3',
    title: 'Proposal already started',
    status: 'todo',
    overrides: { proposed: true },
  });
  await world.seed({ id: 'b1', title: 'Plain backlog', status: 'backlog' });
  return world;
};

const render = (world: ProjectsWorld) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ check: world.check, clock: frozenClock });
};

describe('navigation counts', () => {
  it('[web-001] Board counts the tasks that need me and Backlog the proposals still in Backlog', async () => {
    render(await worldWithTasks());
    expect(await screen.findByRole('link', { name: 'Board, 3 need you' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Backlog, 2 new proposals' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Closed' })).toBeInTheDocument();
  });

  it('[web-001] the counts follow the chosen project', async () => {
    const { user } = render(await worldWithTasks());
    await screen.findByRole('link', { name: 'Board, 3 need you' });
    await user.click(await screen.findByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: /^Alpha\s*\d*$/ }));
    expect(await screen.findByRole('link', { name: 'Board, 2 need you' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Backlog, 1 new proposals' })).toBeInTheDocument();
  });

  it('[web-001] a count that reaches zero disappears from the link', async () => {
    const world = await worldWithTasks();
    const { user } = render(world);
    await screen.findByRole('link', { name: 'Board, 3 need you' });
    await user.click(await screen.findByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: /^Default\s*\d*$/ }));
    await screen.findByRole('link', { name: 'Board, 1 need you' });
    world.tasks = world.tasks.filter((task) => task.status !== 'needs-me');
    world.push('changed');
    await waitFor(() => expect(screen.getByRole('link', { name: 'Board' })).toBeInTheDocument());
    expect(screen.queryByText(/need you/)).not.toBeInTheDocument();
  });

  it('[web-001] the bottom bar carries the same counts on a phone', async () => {
    media.phone = true;
    render(await worldWithTasks());
    expect(await screen.findByRole('link', { name: 'Board, 3 need you' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Backlog, 2 new proposals' })).toBeInTheDocument();
  });

  it('[web-001] the counts sum the servers the board shows', async () => {
    const a = await worldWithTasks();
    const b = new BoardWorld({ session: 'not-required' });
    await b.seed({ id: 'bn1', title: 'B needs me', status: 'needs-me' });
    await b.seed({
      id: 'bp1',
      title: 'B proposal',
      status: 'backlog',
      overrides: { proposed: true },
    });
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
    expect(await screen.findByRole('link', { name: 'Board, 4 need you' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Backlog, 3 new proposals' })).toBeInTheDocument();
  });
});

describe('countNav', () => {
  const card = (status: string, proposed: boolean, projectId: string): BoardCard =>
    ({ task: { status, proposed, projectId } }) as unknown as BoardCard;

  it('counts nothing before the list has loaded', () => {
    expect(countNav(undefined, null)).toEqual({ needsMe: 0, proposals: 0 });
  });

  it('counts only proposals that are still in Backlog, and only the chosen project when one is chosen', () => {
    const cards = [
      card('needs-me', false, 'a'),
      card('needs-me', true, 'b'),
      card('backlog', true, 'a'),
      card('todo', true, 'a'),
    ];
    expect(countNav(cards, null)).toEqual({ needsMe: 2, proposals: 1 });
    expect(countNav(cards, 'b')).toEqual({ needsMe: 1, proposals: 0 });
  });
});
