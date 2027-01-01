import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';

const EPIC = '55555555-5555-4555-8555-555555555551';
const SHIPPED = '55555555-5555-4555-8555-555555555553';

let world: ProjectsWorld;

const render = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

beforeEach(async () => {
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'epics', 'schedules'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
    { id: SHIPPED, projectId: PROJECT_ALPHA, name: 'Retired', icon: null, closed: true },
  ];
  await world.seed({ id: 'h1', title: 'Home chore', status: 'todo' });
  await world.seed({
    id: 'a1',
    title: 'Alpha needs me',
    status: 'needs-me',
    overrides: { projectId: PROJECT_ALPHA, epicId: EPIC },
  });
  await world.seed({
    id: 'a2',
    title: 'Alpha chore',
    status: 'todo',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seedSchedule({
    id: 'alpha-nightly',
    title: 'Alpha nightly',
    projectId: PROJECT_ALPHA,
  });
  await world.seedSchedule({ id: 'home-nightly', title: 'Home nightly' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the project page', () => {
  it('[web-543] the open and needs me counts open the List with that project and status', async () => {
    const { user, router } = render(`/settings/projects/${PROJECT_ALPHA}`);

    await user.click(await screen.findByRole('link', { name: '1 needs me' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/list'));
    expect(router.state.location.search).toBe('?status=needs-me');
    expect(await screen.findByRole('link', { name: /Alpha needs me/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Home chore/ })).not.toBeInTheDocument();
  });

  it('[web-543] the open count asks the List for every status but closed', async () => {
    const { user, router } = render(`/settings/projects/${PROJECT_ALPHA}`);

    await user.click(await screen.findByRole('link', { name: '2 open tasks' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/list'));
    expect(router.state.location.search).toBe(
      '?status=proposals,backlog,todo,blocked,running,waiting,needs-me,done',
    );
    expect(await screen.findByRole('link', { name: /Alpha chore/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Home chore/ })).not.toBeInTheDocument();
  });

  it('[web-543] an archived project shows its counts without a link to a filtered List', async () => {
    const alpha = world.rows.find((row) => row.id === PROJECT_ALPHA);
    Object.assign(alpha ?? {}, { archived: true });
    render(`/settings/projects/${PROJECT_ALPHA}`);

    expect(await screen.findByText('2 open tasks')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '2 open tasks' })).not.toBeInTheDocument();
  });

  it.each([false, true])(
    '[web-641] counts the closed tasks of that project alone, as a link unless it is archived (%s)',
    async (archived) => {
      Object.assign(world.rows.find((row) => row.id === PROJECT_ALPHA) ?? {}, { archived });
      for (const [id, projectId] of [
        ['a3', PROJECT_ALPHA],
        ['a4', PROJECT_ALPHA],
        ['h2', PROJECT_HOME_ID],
      ] as const) {
        await world.seed({
          id,
          title: `Closed ${id}`,
          status: 'done',
          overrides: { projectId, closed: true },
        });
      }
      const { user, router } = render(`/settings/projects/${PROJECT_ALPHA}`);

      const count = await screen.findByText('2 closed');
      expect(count.closest('a') === null).toBe(archived);
      if (archived) return;
      await user.click(count);
      await waitFor(() => expect(router.state.location.search).toBe('?status=closed'));
      expect(await screen.findByRole('link', { name: /Closed a3/ })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Closed h2/ })).not.toBeInTheDocument();
    },
  );

  it('[web-544] lists the epics and the schedules of that project alone', async () => {
    render(`/settings/projects/${PROJECT_ALPHA}`);

    const epics = within(await screen.findByRole('list', { name: 'Epics' }));
    expect(epics.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Launch.*1 open.*1 needs me$/),
    ]);
    const closed = within(screen.getByRole('list', { name: 'Closed epics' }));
    expect(closed.getByRole('listitem')).toHaveTextContent(/^Retired.*Closed /);
    const schedules = within(await screen.findByRole('list', { name: 'Schedules' }));
    expect(schedules.getByText('Alpha nightly')).toBeInTheDocument();
    expect(schedules.queryByText('Home nightly')).not.toBeInTheDocument();
  });
});

describe('the project page cards', () => {
  it('[web-544] says a paused schedule is paused', async () => {
    world.schedules = world.schedules.map((entry) => ({ ...entry, paused: true }));
    render(`/settings/projects/${PROJECT_ALPHA}`);

    const schedules = within(await screen.findByRole('list', { name: 'Schedules' }));
    expect(schedules.getByText('Paused')).toBeInTheDocument();
  });

  it('[web-544] keeps a card that could not be loaded, and Try again loads it', async () => {
    world.failEpicList = true;
    world.failing.add('schedules-list');
    const { user } = render(`/settings/projects/${PROJECT_ALPHA}`);

    const epics = within(await screen.findByRole('region', { name: 'Epics' }));
    const schedules = within(await screen.findByRole('region', { name: 'Schedules' }));
    expect(epics.getByText('The epics could not be loaded.')).toBeInTheDocument();
    expect(schedules.getByText('The schedules could not be loaded.')).toBeInTheDocument();

    world.failEpicList = false;
    world.failing.delete('schedules-list');
    await user.click(epics.getByRole('button', { name: 'Try again' }));
    await user.click(schedules.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('list', { name: 'Epics' })).toBeInTheDocument();
    expect(await screen.findByRole('list', { name: 'Schedules' })).toBeInTheDocument();
  });
});

describe('what the project cards count', () => {
  it('[web-577] counts the open epics and the schedules, and the blocked tasks of an epic', async () => {
    await world.seed({
      id: 'a3',
      title: 'Alpha blocked',
      status: 'todo',
      overrides: { projectId: PROJECT_ALPHA, epicId: EPIC },
    });
    world.dependencies.set('a3', ['a2']);
    world.features = [...world.features, 'dependencies'];
    render(`/settings/projects/${PROJECT_ALPHA}`);

    const epics = within(await screen.findByRole('region', { name: 'Epics' }));
    await waitFor(() =>
      expect(within(epics.getByRole('list', { name: 'Epics' })).getByText('1 blocked')),
    );
    expect(epics.getByText('1', { selector: '.rumo-settings-count-text' })).toBeInTheDocument();
    const schedules = within(await screen.findByRole('region', { name: 'Schedules' }));
    expect(schedules.getByRole('link', { name: '1 schedule' })).toBeInTheDocument();
  });
});

describe('the projects list on a phone', () => {
  it('[web-544] keeps Rename, Archive and Delete in a row menu', async () => {
    media.phone = true;
    const { user } = render('/settings/projects');

    await user.click(await screen.findByRole('button', { name: 'Actions of Alpha' }));

    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Rename',
      'Archive',
      'Delete',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(await screen.findByRole('textbox', { name: 'Name' })).toHaveValue('Alpha');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Actions of Alpha' })).toHaveFocus(),
    );
  });
});
