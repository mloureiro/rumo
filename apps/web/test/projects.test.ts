import { createClientProjectRoute } from '@rumo/contract';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';
import { DIRECTORY_DOCS, DIRECTORY_REPO } from './task-world.js';

const TASK_HOME = '88888888-8888-4888-8888-888888888881';
const TASK_ALPHA = '88888888-8888-4888-8888-888888888882';
const TASK_BRAVO = '88888888-8888-4888-8888-888888888883';
const PROJECT_CHARLIE = '77777777-7777-4777-8777-777777777773';
const FILTER_KEY = /^ab:[^:]+:project-filter$/;

let world: ProjectsWorld;

beforeEach(async () => {
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'schedules', 'directories'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: '🚀', isDefault: false },
    { id: PROJECT_BRAVO, name: 'Bravo', icon: null, isDefault: false },
  ]);
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: TASK_HOME, title: 'Home chore', status: 'todo' });
  await world.seed({
    id: TASK_ALPHA,
    title: 'Alpha chore',
    status: 'todo',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: TASK_BRAVO,
    title: 'Bravo chore',
    status: 'todo',
    overrides: { projectId: PROJECT_BRAVO },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const render = (path = '/') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const pill = async (): Promise<HTMLElement> => screen.findByRole('button', { name: /^Project: / });

const named = (name: string): RegExp => new RegExp(`^${name}( \\d+ open tasks?)?$`);

const openMenu = async (user: UserEvent): Promise<HTMLElement> => {
  await user.click(await pill());
  return screen.findByRole('menu');
};

const choose = async (user: UserEvent, name: string): Promise<void> => {
  const menu = await openMenu(user);
  await user.click(await within(menu).findByRole('menuitem', { name: named(name) }));
};

const writesTo = (path: string) => world.writes.filter((write) => write.path === path);

describe('project filter', () => {
  it('[web-081] the board shows every project together until one is chosen', async () => {
    render();
    expect(await screen.findByText('Home chore')).toBeInTheDocument();
    expect(screen.getByText('Alpha chore')).toBeInTheDocument();
    expect(screen.getByText('Bravo chore')).toBeInTheDocument();
    expect(await pill()).toHaveTextContent('All projects');
  });

  it('[web-081] choosing a project narrows the board and All projects brings the rest back', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await choose(user, 'Alpha');
    await waitFor(() => expect(screen.queryByText('Bravo chore')).not.toBeInTheDocument());
    expect(screen.getByText('Alpha chore')).toBeInTheDocument();
    expect(screen.queryByText('Home chore')).not.toBeInTheDocument();
    expect(await pill()).toHaveTextContent('Alpha');

    await choose(user, 'All projects');
    expect(await screen.findByText('Bravo chore')).toBeInTheDocument();
  });

  it('[web-081] the chosen project is kept on this device as the project id only and survives a reload', async () => {
    const first = render();
    await screen.findByText('Home chore');
    await choose(first.user, 'Bravo');
    await waitFor(() => expect(screen.queryByText('Alpha chore')).not.toBeInTheDocument());
    const keys = Object.keys(localStorage).filter((key) => FILTER_KEY.test(key));
    expect(keys).toHaveLength(1);
    expect(localStorage.getItem(keys[0] ?? '')).toBe(PROJECT_BRAVO);
    expect(Object.keys(sessionStorage)).toEqual([]);
    first.unmount();

    render();
    expect(await screen.findByText('Bravo chore')).toBeInTheDocument();
    expect(screen.queryByText('Alpha chore')).not.toBeInTheDocument();
    await waitFor(async () => expect(await pill()).toHaveTextContent('Bravo'));
  });

  it('[web-081] a project with nothing open names itself, counts the tasks elsewhere and offers all projects', async () => {
    world.rows.push({
      id: PROJECT_CHARLIE,
      name: 'Charlie',
      icon: null,
      isDefault: false,
      archived: false,
    });
    const { user } = render();
    await screen.findByText('Home chore');

    await choose(user, 'Charlie');

    expect(
      await screen.findByRole('heading', { name: 'No open tasks in Charlie' }),
    ).toBeInTheDocument();
    expect(screen.getByText('3 open tasks are in other projects.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(await screen.findByText('Bravo chore')).toBeInTheDocument();
    expect(await pill()).toHaveTextContent('All projects');
  });

  it('[web-081] another device starts on all projects', async () => {
    const first = render();
    await screen.findByText('Home chore');
    await choose(first.user, 'Bravo');
    await waitFor(() => expect(screen.queryByText('Alpha chore')).not.toBeInTheDocument());
    first.unmount();
    localStorage.clear();

    render();
    expect(await screen.findByText('Alpha chore')).toBeInTheDocument();
    expect(screen.getByText('Bravo chore')).toBeInTheDocument();
  });

  it('[web-081] a chosen project that is archived elsewhere falls back to all projects', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await choose(user, 'Alpha');
    await waitFor(() => expect(screen.queryByText('Bravo chore')).not.toBeInTheDocument());
    const row = world.rows.find((candidate) => candidate.id === PROJECT_ALPHA);
    if (row !== undefined) row.archived = true;
    world.push('changed');
    expect(await screen.findByText('Bravo chore')).toBeInTheDocument();
    expect(await pill()).toHaveTextContent('All projects');
    expect(Object.keys(localStorage).filter((key) => FILTER_KEY.test(key))).toEqual([]);
  });

  it('[web-081] the Automation and Closed pages follow the chosen project', async () => {
    await world.seedSchedule({ id: '66666666-6666-4666-8666-666666666661', title: 'Home nightly' });
    await world.seedSchedule({
      id: '66666666-6666-4666-8666-666666666662',
      title: 'Alpha nightly',
      projectId: PROJECT_ALPHA,
    });
    const { user } = render('/automation');
    expect(await screen.findByText('Home nightly')).toBeInTheDocument();
    expect(screen.getByText('Alpha nightly')).toBeInTheDocument();
    await choose(user, 'Alpha');
    expect(await screen.findByText('Alpha nightly')).toBeInTheDocument();
    expect(screen.queryByText('Home nightly')).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Closed' }));
    await screen.findByRole('heading', { name: 'Closed' });
    await waitFor(() =>
      expect(
        world.taskLists.some((path) => path.includes('closed=true&project=' + PROJECT_ALPHA)),
      ).toBe(true),
    );
  });
});

describe('project menu', () => {
  it('[web-082] the header menu lists the projects with their open task counts and picking one narrows the board', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    const menu = await openMenu(user);
    expect(await within(menu).findByRole('menuitem', { name: named('Alpha') })).toHaveTextContent(
      '1',
    );
    expect(within(menu).getByRole('menuitem', { name: named('Bravo') })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: named('Default') })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: named('All projects') })).toHaveTextContent(
      '3',
    );

    await user.click(within(menu).getByRole('menuitem', { name: named('Bravo') }));
    await waitFor(() => expect(screen.queryByText('Alpha chore')).not.toBeInTheDocument());
    expect(screen.getByText('Bravo chore')).toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    const reopened = await openMenu(user);
    expect(within(reopened).getByRole('menuitem', { name: named('Bravo') })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('[web-082] the dropdown is a picker: one item per live project, no row actions, no archived group', async () => {
    world.rows.push({
      id: PROJECT_CHARLIE,
      name: 'Charlie',
      icon: null,
      isDefault: false,
      archived: true,
    });
    const { user } = render();
    await screen.findByText('Home chore');
    const menu = await openMenu(user);
    await within(menu).findByRole('menuitem', { name: named('Bravo') });
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.querySelector('[data-menu-item-label]')?.textContent);
    expect(names).toEqual(['All projects', 'Default', 'Alpha', 'Bravo', 'New project…']);
    expect(within(menu).queryByRole('menuitem', { name: /^Project actions for / })).toBeNull();
    expect(within(menu).queryByText('Archived')).toBeNull();
  });

  it('[web-082] the sidebar, the Menu drawer and the Project combobox are gone', async () => {
    media.phone = true;
    render();
    await pill();
    expect(screen.queryByRole('navigation', { name: 'Projects' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Projects' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument();
  });

  it('[web-082] the chosen project stays across Board, Backlog, Closed and Automation', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await choose(user, 'Alpha');
    for (const page of ['Backlog', 'Closed', 'Automation', 'Board']) {
      await user.click(screen.getByRole('link', { name: new RegExp(`^${page}`) }));
      await waitFor(async () => expect(await pill()).toHaveTextContent('Alpha'));
      expect(await pill()).toBeEnabled();
    }
    expect(await screen.findByText('Alpha chore')).toBeInTheDocument();
    expect(screen.queryByText('Bravo chore')).not.toBeInTheDocument();
  });

  it('[web-082] the pill stays in place, disabled, on Settings and on a task page', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await choose(user, 'Alpha');
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    await waitFor(async () => expect(await pill()).toBeDisabled());
    expect(await pill()).toHaveTextContent('Alpha');
    await user.click(screen.getByRole('link', { name: 'Rumo, board' }));
    await user.click(await screen.findByRole('link', { name: 'Alpha chore' }));
    await waitFor(async () => expect(await pill()).toBeDisabled());
    expect(await pill()).toHaveTextContent('Alpha');
  });

  it('[web-082] the pill is disabled from its first render on Settings and on a task page', async () => {
    const settings = render('/settings');
    expect(await pill()).toBeDisabled();
    settings.unmount();
    render(`/tasks/${TASK_HOME}`);
    expect(await pill()).toBeDisabled();
  });

  it('[web-082] on a phone the pill opens the same menu above the bottom bar', async () => {
    media.phone = true;
    const { user } = render();
    const menu = await openMenu(user);
    expect(await within(menu).findByRole('menuitem', { name: named('Bravo') })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });

  it('[web-082] a server without projects shows no project pill', async () => {
    world.features = ['schedules'];
    media.phone = true;
    render();
    await screen.findByRole('navigation', { name: 'Main' });
    expect(screen.queryByRole('button', { name: /^Project: / })).not.toBeInTheDocument();
  });
});

describe('project management', () => {
  it('[web-083] a project is created from the dropdown and appears in it', async () => {
    const { user } = render();
    const menu = await openMenu(user);
    await user.click(await within(menu).findByRole('menuitem', { name: 'New project…' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    await user.type(within(dialog).getByLabelText('Name'), 'Charlie');
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(writesTo(createClientProjectRoute.path)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(
      await within(await openMenu(user)).findByRole('menuitem', { name: named('Charlie') }),
    ).toBeInTheDocument();
  });

  it('[web-083] Create waits for a name', async () => {
    const { user } = render();
    const menu = await openMenu(user);
    await user.click(await within(menu).findByRole('menuitem', { name: 'New project…' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    expect(within(dialog).getByRole('button', { name: 'Create project' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Name'), '   ');
    expect(within(dialog).getByRole('button', { name: 'Create project' })).toBeDisabled();
  });
});

describe('default project', () => {
  it('[web-106] a project with no name shows Default in the menu and on its cards', async () => {
    const { user } = render();
    const menu = await openMenu(user);
    expect(
      await within(menu).findByRole('menuitem', { name: named('Default') }),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    const card = (await screen.findByText('Home chore')).closest('article');
    expect(card).not.toBeNull();
    expect(within(card as HTMLElement).getByText('Default')).toBeInTheDocument();
  });

  it('[web-106] filtering by the unnamed project shows its tasks', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await choose(user, 'Default');
    await waitFor(() => expect(screen.queryByText('Alpha chore')).not.toBeInTheDocument());
    expect(screen.getByText('Home chore')).toBeInTheDocument();
  });
});

describe('directories per project', () => {
  beforeEach(() => {
    world.directories = [
      { id: DIRECTORY_REPO, path: '/srv/repo' },
      { id: DIRECTORY_DOCS, path: '/alpha/docs', projectId: PROJECT_ALPHA },
    ];
  });

  const openForm = async (user: UserEvent): Promise<HTMLElement> => {
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await within(dialog).findByRole('button', { name: /^Project: / });
    await waitFor(() =>
      expect(within(dialog).getByRole('combobox', { name: /^Runs on: / })).toBeEnabled(),
    );
    return dialog;
  };

  const directoryPaths = async (
    user: UserEvent,
    dialog: HTMLElement,
  ): Promise<(string | null)[]> => {
    await user.click(within(dialog).getByRole('combobox', { name: /^Runs on: / }));
    const list = await screen.findByRole('listbox', { name: 'Runs on' });
    const paths = within(list)
      .getAllByRole('option')
      .slice(1)
      .map((option) => option.textContent);
    await user.keyboard('{Escape}');
    return paths;
  };

  it('[web-084] the form offers only the directories of the chosen project', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    const form = within(dialog);
    expect(await directoryPaths(user, dialog)).toEqual(['/srv/repo']);

    await user.click(form.getByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Alpha' }));
    await waitFor(() => expect(form.getByRole('button', { name: 'Project: Alpha' })).toBeVisible());
    await waitFor(async () => expect(await directoryPaths(user, dialog)).toEqual(['/alpha/docs']));
  });

  it('[web-084] the form starts on the project chosen in the header', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await choose(user, 'Alpha');
    const dialog = await openForm(user);
    expect(within(dialog).getByRole('button', { name: 'Project: Alpha' })).toBeInTheDocument();
    expect(await directoryPaths(user, dialog)).toEqual(['/alpha/docs']);
  });

  it('[web-084] a new task of a project other than the default sends that project', async () => {
    const created: Record<string, unknown>[] = [];
    const answer = world.fetch.getMockImplementation();
    world.fetch.mockImplementation(async (input, init) => {
      if (new URL(String(input), 'http://localhost').pathname === '/api/client/tasks/create') {
        created.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ task: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return answer?.(input, init) ?? new Response(null, { status: 500 });
    });
    const { user } = render();
    const dialog = await openForm(user);
    const form = within(dialog);
    await user.click(form.getByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Alpha' }));
    await user.click(await form.findByRole('combobox', { name: /^Runs on: / }));
    await user.click(await screen.findByRole('option', { name: '/alpha/docs' }));
    await user.type(form.getByRole('textbox', { name: 'Prompt' }), 'Write the docs');
    await user.click(form.getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      projectId: PROJECT_ALPHA,
      place: { machine: 'laptop', directoryId: DIRECTORY_DOCS },
    });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });
});
