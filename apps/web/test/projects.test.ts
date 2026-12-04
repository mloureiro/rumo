import {
  archiveClientProjectRoute,
  createClientProjectRoute,
  deleteClientProjectRoute,
  unarchiveClientProjectRoute,
  updateClientProjectRoute,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock } from './board-world.js';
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

const actionsOf = async (user: UserEvent, name: string, action: string): Promise<void> => {
  const menu = await openMenu(user);
  await user.click(
    await within(menu).findByRole('menuitem', { name: `Project actions for ${name}` }),
  );
  await user.click(await within(menu).findByRole('menuitem', { name: action }));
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
  it('[web-083] a project is created with its name and icon sealed', async () => {
    const { user } = render();
    const menu = await openMenu(user);
    await user.click(await within(menu).findByRole('menuitem', { name: 'New project…' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    await user.type(within(dialog).getByLabelText('Name'), 'Charlie');
    await user.type(within(dialog).getByLabelText('Icon'), '🌱');
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(writesTo(createClientProjectRoute.path)).toHaveLength(1));
    const sent = writesTo(createClientProjectRoute.path)[0]?.body ?? {};
    const id = String(sent.id);
    const keys = await OWNER_KEYS;
    expect(String(sent.name)).not.toContain('Charlie');
    expect(await open(keys, bindings.projectName(id), String(sent.name))).toBe('Charlie');
    expect(await open(keys, bindings.projectIcon(id), String(sent.icon))).toBe('🌱');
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

  it('[web-083] a project is renamed with the new name sealed', async () => {
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Rename');
    const dialog = await screen.findByRole('dialog', { name: 'Rename project' });
    const field = within(dialog).getByLabelText('Name');
    expect(field).toHaveValue('Bravo');
    await user.clear(field);
    await user.type(field, 'Delta');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(writesTo(updateClientProjectRoute.path)).toHaveLength(1));
    const sent = writesTo(updateClientProjectRoute.path)[0]?.body ?? {};
    expect(sent.id).toBe(PROJECT_BRAVO);
    expect(
      await open(await OWNER_KEYS, bindings.projectName(PROJECT_BRAVO), String(sent.name)),
    ).toBe('Delta');
    expect(
      await within(await openMenu(user)).findByRole('menuitem', { name: named('Delta') }),
    ).toBeInTheDocument();
  });

  it('[web-083] a project gets a new icon sealed and an empty icon removes it', async () => {
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Change icon');
    let dialog = await screen.findByRole('dialog', { name: 'Change icon' });
    await user.type(within(dialog).getByLabelText('Icon'), '🔥');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writesTo(updateClientProjectRoute.path)).toHaveLength(1));
    const sent = writesTo(updateClientProjectRoute.path)[0]?.body ?? {};
    expect(
      await open(await OWNER_KEYS, bindings.projectIcon(PROJECT_BRAVO), String(sent.icon)),
    ).toBe('🔥');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await actionsOf(user, 'Bravo', 'Change icon');
    dialog = await screen.findByRole('dialog', { name: 'Change icon' });
    const field = within(dialog).getByLabelText('Icon');
    expect(field).toHaveValue('🔥');
    await user.clear(field);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writesTo(updateClientProjectRoute.path)).toHaveLength(2));
    expect(writesTo(updateClientProjectRoute.path)[1]?.body).toEqual({
      id: PROJECT_BRAVO,
      icon: null,
    });
  });

  it('[web-083] an archived project leaves the list for the Archived group and can be restored', async () => {
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Archive');
    await waitFor(() => expect(writesTo(archiveClientProjectRoute.path)).toHaveLength(1));
    let menu = await openMenu(user);
    await waitFor(() =>
      expect(
        within(menu).queryByRole('menuitem', { name: named('Bravo') }),
      ).not.toBeInTheDocument(),
    );
    expect(within(menu).getByText('Archived')).toBeInTheDocument();

    await user.click(await within(menu).findByRole('menuitem', { name: 'Unarchive Bravo' }));
    await waitFor(() => expect(writesTo(unarchiveClientProjectRoute.path)).toHaveLength(1));
    menu = await openMenu(user);
    expect(await within(menu).findByRole('menuitem', { name: named('Bravo') })).toBeInTheDocument();
    expect(within(menu).queryByText('Archived')).not.toBeInTheDocument();
  });

  it('[web-083] the default project can be renamed but not archived or deleted', async () => {
    const { user } = render();
    const menu = await openMenu(user);
    await user.click(
      await within(menu).findByRole('menuitem', { name: 'Project actions for Default' }),
    );
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Change icon' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('[web-083] an empty project is deleted without asking about tasks', async () => {
    world.tasks = world.tasks.filter((task) => task.projectId !== PROJECT_BRAVO);
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete project' });
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await waitFor(() => expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(1));
    expect(writesTo(deleteClientProjectRoute.path)[0]?.body).toEqual({ id: PROJECT_BRAVO });
    await waitFor(async () =>
      expect(
        within(await openMenu(user)).queryByRole('menuitem', { name: named('Bravo') }),
      ).not.toBeInTheDocument(),
    );
  });

  it('[web-083] deleting a project with tasks asks and moves them to the default project', async () => {
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete project' });
    expect(within(dialog).getByRole('radio', { name: /move.*default/i })).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: /delete.*tasks/i })).not.toBeChecked();
    expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await waitFor(() => expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(1));
    expect(writesTo(deleteClientProjectRoute.path)[0]?.body).toEqual({
      id: PROJECT_BRAVO,
      then: 'move-to-default',
    });
    await waitFor(() =>
      expect(world.tasks.find((task) => task.id === TASK_BRAVO)?.projectId).toBe(PROJECT_HOME_ID),
    );
  });

  it('[web-083] Cancel closes the delete dialog without deleting', async () => {
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete project' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(0);
  });

  it('[web-083] deleting a project with tasks can delete the tasks too', async () => {
    const { user } = render();
    await actionsOf(user, 'Alpha', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete project' });
    await user.click(within(dialog).getByRole('radio', { name: /delete.*tasks/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await waitFor(() => expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(1));
    expect(writesTo(deleteClientProjectRoute.path)[0]?.body).toEqual({
      id: PROJECT_ALPHA,
      then: 'delete',
    });
    await waitFor(() => expect(world.tasks.map((task) => task.id)).not.toContain(TASK_ALPHA));
  });

  it('[web-083] a project with only directories asks what happens to them', async () => {
    world.tasks = [];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', projectId: PROJECT_BRAVO }];
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Delete');
    const dialog = await screen.findByRole('dialog', { name: 'Delete project' });
    expect(within(dialog).getByRole('radio', { name: /move.*default/i })).toBeInTheDocument();
  });

  it('[web-083] a refused change shows the server message and keeps the dialog open', async () => {
    const { user } = render();
    await actionsOf(user, 'Bravo', 'Rename');
    const dialog = await screen.findByRole('dialog', { name: 'Rename project' });
    world.rows = world.rows.filter((row) => row.id !== PROJECT_BRAVO);
    await user.type(within(dialog).getByLabelText('Name'), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('No such project.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Rename project' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();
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

  it('[web-106] renaming the unnamed project replaces Default', async () => {
    const { user } = render();
    await actionsOf(user, 'Default', 'Rename');
    const dialog = await screen.findByRole('dialog', { name: 'Rename project' });
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    await user.type(within(dialog).getByLabelText('Name'), 'Inbox');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const menu = await openMenu(user);
    expect(await within(menu).findByRole('menuitem', { name: named('Inbox') })).toBeInTheDocument();
    expect(
      within(menu).queryByRole('menuitem', { name: named('Default') }),
    ).not.toBeInTheDocument();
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
