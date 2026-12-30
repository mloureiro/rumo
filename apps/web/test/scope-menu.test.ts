import { listClientEpicsRoute, listClientProjectsRoute } from '@rumo/contract';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appRoutes } from '../src/app/routes.js';
import { createBrowserRegistry, type ConnectionCheck } from '../src/servers/index.js';
import { frozenClock, type SeedTask } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { PAGE_ORIGIN, alreadyUnlocked, renderApp } from './render.js';
import {
  chooseServer,
  closeScope,
  column,
  openScope,
  pickRow,
  rowNamed,
  scopePill,
} from './scope.js';
import { media } from './setup.js';

const EPIC_LAUNCH = '55555555-5555-4555-8555-555555555551';
const EPIC_RETIRED = '55555555-5555-4555-8555-555555555553';
const B_ORIGIN = 'https://b.example';
const LAUNCH_TASK = 'a1';

const seeded = async (tasks: readonly SeedTask[]): Promise<ProjectsWorld> => {
  const world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'epics', 'epics-without-task', 'proposal-seen'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    { id: PROJECT_BRAVO, name: 'Bravo', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC_LAUNCH, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
    { id: EPIC_RETIRED, projectId: PROJECT_ALPHA, name: 'Retired', icon: null, closed: true },
  ];
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  for (const task of tasks) await world.seed(task);
  return world;
};

const TASKS: readonly SeedTask[] = [
  { id: 'h1', title: 'Home chore', status: 'todo' },
  {
    id: LAUNCH_TASK,
    title: 'Alpha needs me',
    status: 'needs-me',
    overrides: { projectId: PROJECT_ALPHA, epicId: EPIC_LAUNCH },
  },
  {
    id: 'b1',
    title: 'Bravo idea',
    status: 'backlog',
    overrides: { projectId: PROJECT_BRAVO, proposed: true, createdBy: 'agent' },
  },
];

let world: ProjectsWorld;

beforeEach(async () => {
  media.phone = false;
  world = await seeded(TASKS);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const render = (path = '/') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const ON_B: readonly SeedTask[] = [{ id: 'x1', title: 'On B', status: 'needs-me' }];

const openTwo = async (silent = false, path = '/', onB = ON_B) => {
  const other = await seeded(onB);
  const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
  const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
  if (!added.ok) throw new Error('the server was not added');
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL, init?: RequestInit) =>
      (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? other : world).fetch(input, init),
    ),
  );
  const check: ConnectionCheck = async (server, transport) => {
    if (server.id !== added.entry.id) return world.check(server, transport);
    return silent ? { state: 'unreachable' } : other.check(server, transport);
  };
  const mount = () =>
    renderApp({ path, registry, check, inspectKeys: alreadyUnlocked, clock: frozenClock });
  const first = mount();
  return {
    ...first,
    other,
    reload: () => {
      first.unmount();
      return mount();
    },
  };
};

const names = (inColumn: HTMLElement): (string | null)[] =>
  within(inColumn)
    .getAllByRole('button')
    .map((row) => row.getAttribute('aria-label') ?? row.textContent);

describe('scope pill', () => {
  it('[web-550] one pill names the server, the project and the epic, with only one server too', async () => {
    const { user } = render();
    expect(await scopePill()).toHaveAccessibleName('Scope: localhost, All projects');
    const menu = await openScope(user);
    await pickRow(user, await column(menu, 'Project'), 'Alpha');
    await pickRow(user, await column(menu, /^Epic/), 'Launch');
    expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Launch');
    expect(await scopePill()).toHaveTextContent('localhost›Alpha›Launch');
    expect(screen.queryByRole('button', { name: /^(Server|Project|Epic): / })).toBeNull();
  });

  it('[web-550] with several servers the pill starts with All servers or the chosen one', async () => {
    const { user } = await openTwo();
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: All servers, All projects'),
    );
    await pickRow(user, await column(await openScope(user), 'Server'), 'Server B');
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: Server B, All projects'),
    );
  });
});

describe('scope menu', () => {
  it('[web-551] one server has a project and an epic column with what waits in each', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    const menu = await openScope(user);
    expect(within(menu).queryByRole('region', { name: 'Server' })).toBeNull();
    const projects = await column(menu, 'Project');
    await within(projects).findByRole('button', { name: rowNamed('Alpha') });
    expect(names(projects)).toEqual([
      'All projects, 3 open tasks, 1 need you, 1 new proposal',
      'Default, 1 open task',
      'Alpha, 1 open task, 1 need you',
      'Bravo, 1 open task, 1 new proposal',
      'New project…',
    ]);
    expect(await column(menu, /^Epic/)).toHaveTextContent('Choose a project to see its epics.');
    expect(menu).toHaveTextContent('Filters Board, List and Automation.');

    await pickRow(user, projects, 'Alpha');
    const epics = await column(menu, 'Epic · Alpha');
    await within(epics).findByRole('button', { name: rowNamed('Launch') });
    expect(names(epics)).toEqual([
      'All epics',
      'Launch, 1 open task, 1 need you',
      'Closed · 1',
      'New epic…',
    ]);
    expect(epics).toHaveTextContent('Epics filter the board and the list.');
    await user.click(within(epics).getByRole('button', { name: 'Closed · 1' }));
    expect(within(epics).getByRole('button', { name: 'Retired' })).toBeInTheDocument();
  });

  it('[web-551] several servers say whether each answers, and a silent one shows no count', async () => {
    const { user } = await openTwo(true);
    await screen.findByText('Home chore');
    const servers = await column(await openScope(user), 'Server');
    await waitFor(() =>
      expect(names(servers)).toEqual([
        'All servers, 1 need you, 1 new proposal',
        'localhost, Online, 1 need you, 1 new proposal',
        'Server B, Not answering, retrying',
      ]),
    );
  });

  it('[web-551] a server without epics has no third column and asks for none', async () => {
    world.features = ['projects'];
    const { user } = render();
    await screen.findByText('Home chore');
    const menu = await openScope(user);
    await column(menu, 'Project');
    expect(within(menu).queryByRole('region', { name: /^Epic/ })).toBeNull();
    expect(world.epicLists).toBe(0);
  });

  it('[web-552] a server or a project keeps the menu open on the next column, an epic closes it', async () => {
    const { user } = await openTwo();
    await screen.findByText('On B');
    const menu = await openScope(user);
    await pickRow(user, await column(menu, 'Server'), 'localhost');
    const projects = await column(menu, 'Project');
    const own = await within(projects).findByRole('group', { name: 'localhost' });
    await waitFor(() =>
      expect(within(own).getByRole('button', { name: rowNamed('All projects') })).toHaveFocus(),
    );
    await pickRow(user, own, 'Alpha');
    const epics = await column(menu, 'Epic · Alpha');
    await waitFor(() =>
      expect(within(epics).getByRole('button', { name: 'All epics' })).toHaveFocus(),
    );
    await user.click(await within(epics).findByRole('button', { name: rowNamed('Launch') }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Scope' })).toBeNull());
    expect(await scopePill()).toHaveFocus();
  });

  it('[web-552] a project of a server the choice leaves out is still offered', async () => {
    const { user } = await openTwo();
    await screen.findByText('On B');
    const menu = await openScope(user);
    await pickRow(user, await column(menu, 'Server'), 'localhost');
    await waitFor(() => expect(screen.queryByText('On B')).toBeNull());
    const projects = await column(menu, 'Project');
    const other = await within(projects).findByRole('group', { name: 'Server B' });
    await within(other).findByRole('button', { name: rowNamed('All projects') });
    const own = within(projects).getByRole('group', { name: 'localhost' });
    expect(within(own).getByRole('button', { current: true })).toHaveAccessibleName(
      rowNamed('All projects'),
    );
    expect(within(other).queryByRole('button', { current: true })).toBeNull();
    await pickRow(user, other, 'Bravo');
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: Server B, Bravo'),
    );
  });

  it('[web-552] choosing a server that does not answer leaves focus on its row', async () => {
    const { user } = await openTwo(true);
    await screen.findByText('Home chore');
    const servers = await column(await openScope(user), 'Server');
    await within(servers).findByRole('button', { name: /^Server B, Not answering/ });
    await pickRow(user, servers, 'Server B');
    await waitFor(() =>
      expect(within(servers).getByRole('button', { name: rowNamed('Server B') })).toHaveFocus(),
    );
  });

  it('[web-552] a project of another server switches to that server', async () => {
    const { user } = await openTwo();
    await screen.findByText('On B');
    const projects = await column(await openScope(user), 'Project');
    const group = await within(projects).findByRole('group', { name: 'Server B' });
    await pickRow(user, group, 'Alpha');
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: Server B, Alpha'),
    );
    await waitFor(() => expect(screen.queryByText('Home chore')).toBeNull());
  });

  it('[web-553] the menu opens on the current row and moves with the arrows, Home and End, and Escape returns to the pill', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await pickRow(user, await column(await openScope(user), 'Project'), 'Alpha');
    await closeScope(user);
    (await scopePill()).focus();

    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('dialog', { name: 'Scope' });
    const row = (name: string) => within(menu).getByRole('button', { name: rowNamed(name) });
    await waitFor(() => expect(row('Alpha')).toHaveFocus());
    expect(row('Alpha')).toHaveAttribute('aria-current', 'true');
    await user.keyboard('{ArrowDown}');
    expect(row('Bravo')).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(row('Default')).toHaveFocus();
    await user.keyboard('{End}');
    expect(row('New project…')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(row('All projects')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(row('All epics')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(row('Alpha')).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Scope' })).toBeNull());
    expect(await scopePill()).toHaveFocus();
  });

  it('[web-553] an arrow pressed as the menu opens is not undone by a later autofocus', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await pickRow(user, await column(await openScope(user), 'Project'), 'Alpha');
    await within(await column(screen.getByRole('dialog', { name: 'Scope' }), /^Epic/)).findByRole(
      'button',
      { name: 'All epics' },
    );
    await closeScope(user);
    const pill = await scopePill();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fireEvent.click(pill);
      const menu = screen.getByRole('dialog', { name: 'Scope' });
      const current = within(menu).getByRole('button', { name: rowNamed('Alpha') });
      expect(current).toHaveFocus();
      fireEvent.keyDown(current, { key: 'ArrowRight' });
      act(() => void vi.runAllTimers());
      expect(within(menu).getByRole('button', { name: 'All epics' })).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });

  it('[web-553] browser Back closes the menu', async () => {
    vi.stubGlobal('fetch', world.fetch);
    const router = createMemoryRouter(appRoutes, {
      initialEntries: ['/list', '/'],
      initialIndex: 1,
    });
    const { user } = renderApp({ router, check: world.check, clock: frozenClock });
    await screen.findByText('Home chore');
    await openScope(user);
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Scope' })).toBeNull());
  });

  it('[web-553] Tab stays inside the menu', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    const menu = await openScope(user);
    const project = await column(menu, 'Project');
    const last = await within(project).findByRole('button', { name: 'New project…' });
    last.focus();
    await user.tab();
    expect(menu.contains(document.activeElement)).toBe(true);
    const first = document.activeElement as HTMLElement;
    await user.tab({ shift: true });
    expect(last).toHaveFocus();
    expect(first).not.toBe(last);
  });

  it('[web-554] a project or epic list that fails says so in its column with Try again', async () => {
    let failing = [listClientProjectsRoute.path, listClientEpicsRoute.path] as string[];
    const answer = world.fetch.getMockImplementation();
    world.fetch.mockImplementation(async (input, init) => {
      const { pathname } = new URL(String(input), PAGE_ORIGIN);
      if (failing.includes(pathname)) return new Response('boom', { status: 500 });
      return answer?.(input, init) ?? new Response(null, { status: 500 });
    });
    const { user } = render();
    await screen.findByText('Home chore');
    const menu = await openScope(user);
    const projects = await column(menu, 'Project');
    expect(await within(projects).findByRole('alert')).toHaveTextContent(
      'The projects could not be loaded.',
    );
    failing = [listClientEpicsRoute.path];
    await user.click(within(projects).getByRole('button', { name: 'Try again' }));
    await pickRow(user, projects, 'Alpha');
    const epics = await column(menu, 'Epic · Alpha');
    expect(await within(epics).findByRole('alert')).toHaveTextContent(
      'The epics could not be loaded.',
    );
    failing = [];
    await user.click(within(epics).getByRole('button', { name: 'Try again' }));
    expect(
      await within(epics).findByRole('button', { name: rowNamed('Launch') }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(epics).getByRole('button', { name: 'All epics' })).toHaveFocus(),
    );
  });

  it('[web-555] on Settings the pill picks a project and stays on the page', async () => {
    const { user, router } = render('/settings/links');
    const menu = await openScope(user);
    await pickRow(user, await column(menu, 'Project'), 'Alpha');
    await closeScope(user);
    expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha');
    expect(router.state.location.pathname).toBe('/settings/links');
  });

  it('[web-555] on a task the pill names its server, project and epic, and marks them in the menu', async () => {
    const { user } = render(`/tasks/${LAUNCH_TASK}`);
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Launch'),
    );
    const menu = await openScope(user);
    expect(
      await within(await column(menu, 'Project')).findByRole('button', { name: rowNamed('Alpha') }),
    ).toHaveAttribute('aria-current', 'true');
    expect(
      await within(await column(menu, 'Epic · Alpha')).findByRole('button', {
        name: rowNamed('Launch'),
      }),
    ).toHaveAttribute('aria-current', 'true');
  });

  it('[web-555] a project picked on a task opens the board with it and offers its epics', async () => {
    const { user, router } = render(`/tasks/${LAUNCH_TASK}`);
    const menu = await openScope(user);
    await pickRow(user, await column(menu, 'Project'), 'Bravo');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Bravo');
    expect(await column(menu, 'Epic · Bravo')).toBeInTheDocument();
  });

  it("[web-555] an epic picked on a task narrows the board to it in the task's own project", async () => {
    const { user, router } = render(`/tasks/${LAUNCH_TASK}`);
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Launch'),
    );
    await pickRow(user, await column(await openScope(user), 'Epic · Alpha'), 'Launch');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Launch');
    expect(screen.queryByText('Home chore')).toBeNull();
  });

  it('[web-555] an epic created on a task opens the board narrowed to it', async () => {
    const { user, router } = render(`/tasks/${LAUNCH_TASK}`);
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Launch'),
    );
    const epics = await column(await openScope(user), 'Epic · Alpha');
    await user.click(await within(epics).findByRole('button', { name: 'New epic…' }));
    const dialog = await screen.findByRole('dialog', { name: /^New epic/ });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Payments{Enter}');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Payments'),
    );
  });

  it('[web-555] with several servers in view an epic picked on a task chooses its server', async () => {
    const { user, router } = await openTwo(false, `/tasks/${LAUNCH_TASK}`);
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Launch'),
    );
    await pickRow(user, await column(await openScope(user), 'Epic · Alpha'), 'Launch');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await scopePill()).toHaveAccessibleName('Scope: localhost, Alpha, Launch');
  });

  it('[web-001] on a task Board stays the current item, and on a phone the header holds the way back', async () => {
    const desktop = render(`/tasks/${LAUNCH_TASK}`);
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Board' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    desktop.unmount();

    media.phone = true;
    const { user, router } = render(`/tasks/${LAUNCH_TASK}`);
    await screen.findByRole('heading', { level: 1, name: 'Alpha needs me' });
    const header = within(screen.getAllByRole('banner')[0] as HTMLElement);
    expect(header.queryByRole('link', { name: /^Rumo/ })).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Back to Board' })).toHaveLength(1);
    await user.click(header.getByRole('link', { name: 'Back to Board' }));
    expect(router.state.location.pathname).toBe('/');
  });

  it('[web-560] on a phone Tab stays inside the sheet, its Close button included', async () => {
    media.phone = true;
    const { user } = render();
    await screen.findByText('Home chore');
    const sheet = await openScope(user);
    const close = within(sheet).getByRole('button', { name: 'Close dialog' });
    const last = await within(await column(sheet, 'Project')).findByRole('button', {
      name: 'New project…',
    });
    last.focus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(last).toHaveFocus();
  });

  it('[web-562] with several servers in view no epic narrows, and each server keeps its own', async () => {
    const { user, reload } = await openTwo(false, '/', [
      ...ON_B,
      {
        id: 'x2',
        title: 'Alpha outside the epic',
        status: 'needs-me',
        overrides: { projectId: PROJECT_ALPHA },
      },
      {
        id: 'x3',
        title: 'Alpha in the epic',
        status: 'todo',
        overrides: { projectId: PROJECT_ALPHA, epicId: EPIC_LAUNCH },
      },
    ]);
    await screen.findByText('On B');
    const menu = await openScope(user);
    const projects = await column(menu, 'Project');
    await pickRow(user, await within(projects).findByRole('group', { name: 'Server B' }), 'Alpha');
    await pickRow(user, await column(menu, 'Epic · Alpha'), 'Launch');
    await waitFor(() => expect(screen.queryByText('Alpha outside the epic')).toBeNull());

    await chooseServer(user, 'All servers');
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: All servers, Some projects'),
    );
    expect(await scopePill()).toHaveAttribute('title', 'All servers › Some projects');
    expect(await screen.findByText('Alpha outside the epic')).toBeInTheDocument();
    expect(screen.queryByText('On B')).toBeNull();

    const reloaded = reload();
    expect(await screen.findByText('Alpha outside the epic')).toBeInTheDocument();
    expect(screen.getByText('Alpha in the epic')).toBeInTheDocument();
    expect(await scopePill()).toHaveAccessibleName('Scope: All servers, Some projects');

    await chooseServer(reloaded.user, 'Server B');
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: Server B, Alpha, Launch'),
    );
    expect(
      await screen.findByText('Alpha in the epic', { ignore: '.rumo-epic-root-title' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Alpha outside the epic')).toBeNull();
  });

  const narrowBToAlpha = async () => {
    const app = await openTwo(false, '/', [
      ...ON_B,
      {
        id: 'x2',
        title: 'Alpha on B',
        status: 'todo',
        overrides: { projectId: PROJECT_ALPHA },
      },
    ]);
    await screen.findByText('On B');
    const menu = await openScope(app.user);
    const projects = await column(menu, 'Project');
    await pickRow(
      app.user,
      await within(projects).findByRole('group', { name: 'Server B' }),
      'Alpha',
    );
    await closeScope(app.user);
    await chooseServer(app.user, 'All servers');
    await waitFor(() => expect(screen.queryByText('On B')).toBeNull());
    return app;
  };

  it('[web-565] a project archived elsewhere stops narrowing its server under All servers', async () => {
    const { other, reload } = await narrowBToAlpha();
    other.rows = other.rows.map((row) =>
      row.id === PROJECT_ALPHA ? { ...row, archived: true } : row,
    );
    const { user } = reload();
    expect(await screen.findByText('On B')).toBeInTheDocument();
    await waitFor(async () =>
      expect(await scopePill()).toHaveAccessibleName('Scope: All servers, All projects'),
    );
    const projects = await column(await openScope(user), 'Project');
    const group = await within(projects).findByRole('group', { name: 'Server B' });
    expect(
      await within(group).findByRole('button', { name: rowNamed('All projects') }),
    ).toHaveAttribute('aria-current', 'true');
  });

  it('[web-565] a server whose project list failed keeps its choice', async () => {
    const { other, reload } = await narrowBToAlpha();
    const answer = other.fetch.getMockImplementation();
    if (answer === undefined) throw new Error('the server has no answers');
    let listed = 0;
    other.fetch.mockImplementation(async (input, init) => {
      if (new URL(String(input), B_ORIGIN).pathname !== listClientProjectsRoute.path)
        return answer(input, init);
      listed += 1;
      return new Response('boom', { status: 500 });
    });
    reload();
    await waitFor(() => expect(listed).toBeGreaterThan(0));
    expect(await screen.findByText('Alpha on B')).toBeInTheDocument();
    expect(screen.queryByText('On B')).toBeNull();
    expect(await scopePill()).toHaveAccessibleName('Scope: All servers, Some projects');
  });

  it('[web-560] on a phone the scope is a sheet with a close button that returns to the pill', async () => {
    media.phone = true;
    const { user } = render();
    await screen.findByText('Home chore');
    const sheet = await openScope(user);
    await column(sheet, 'Project');
    await user.click(within(sheet).getByRole('button', { name: 'Close dialog' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Scope' })).toBeNull());
    expect(await scopePill()).toHaveFocus();
  });
});
