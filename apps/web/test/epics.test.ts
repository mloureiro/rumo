import {
  closeClientEpicRoute,
  createClientEpicRoute,
  createClientTaskRoute,
  deleteClientEpicRoute,
  getClientTaskRoute,
  setEpicClientTaskRoute,
  updateClientEpicRoute,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock, type SeedTask } from './board-world.js';
import { inPlace, toastOf } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';

const EPIC_LAUNCH = '55555555-5555-4555-8555-555555555551';
const EPIC_CLEANUP = '55555555-5555-4555-8555-555555555552';
const EPIC_RETIRED = '55555555-5555-4555-8555-555555555553';
const FILTER_KEY = /^ab:[^:]+:epic-filter$/;

let world: ProjectsWorld;

const inAlpha = (epicId: string | null) => ({ projectId: PROJECT_ALPHA, epicId });

beforeEach(async () => {
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'epics'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    { id: PROJECT_BRAVO, name: 'Bravo', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC_LAUNCH, projectId: PROJECT_ALPHA, name: 'Launch', icon: '🚀', closed: false },
    { id: EPIC_CLEANUP, projectId: PROJECT_ALPHA, name: 'Cleanup', icon: null, closed: false },
    { id: EPIC_RETIRED, projectId: PROJECT_ALPHA, name: 'Retired', icon: null, closed: true },
  ];
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  const launch = inAlpha(EPIC_LAUNCH);
  const tasks: readonly SeedTask[] = [
    { id: 'h1', title: 'Home chore', status: 'todo' },
    { id: 'b1', title: 'Bravo chore', status: 'todo', overrides: { projectId: PROJECT_BRAVO } },
    { id: 'l1', title: 'Launch needs me', status: 'needs-me', overrides: launch },
    { id: 'l2', title: 'Launch running', status: 'running', overrides: launch },
    { id: 'l3', title: 'Launch todo', status: 'todo', overrides: launch },
    { id: 'l4', title: 'Launch parked', status: 'backlog', overrides: launch },
    {
      id: 'l5',
      title: 'Launch proposal',
      status: 'backlog',
      overrides: { ...launch, proposed: true, createdBy: 'agent' },
    },
    { id: 'l6', title: 'Launch done', status: 'done', overrides: launch },
    {
      id: 'l7',
      title: 'Launch closed task',
      status: 'done',
      overrides: { ...launch, closed: true },
    },
    { id: 'c1', title: 'Cleanup todo', status: 'todo', overrides: inAlpha(EPIC_CLEANUP) },
    { id: 'a1', title: 'Alpha loose needs me', status: 'needs-me', overrides: inAlpha(null) },
    {
      id: 'a2',
      title: 'Alpha loose closed',
      status: 'done',
      overrides: { ...inAlpha(null), closed: true },
    },
  ];
  for (const task of tasks) await world.seed(task);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const render = (path = '/') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const named = (name: string): RegExp => new RegExp(`^${name}( \\d+ open tasks?)?$`);

const chooseProject = async (user: UserEvent, name: string): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: /^Project: / }));
  const menu = await screen.findByRole('menu');
  await user.click(await within(menu).findByRole('menuitem', { name: named(name) }));
};

const epicPill = (): Promise<HTMLElement> => screen.findByRole('button', { name: /^Epic: / });

const chooseEpic = async (user: UserEvent, name: string): Promise<void> => {
  await user.click(await epicPill());
  const menu = await screen.findByRole('menu');
  await user.click(await within(menu).findByRole('menuitem', { name: new RegExp(`^${name}\\b`) }));
};

const inAlphaWithLaunch = async (path = '/') => {
  const app = render(path);
  await screen.findByRole('button', { name: /^Project: / });
  await chooseProject(app.user, 'Alpha');
  await chooseEpic(app.user, 'Launch');
  return app;
};

const strip = async (): Promise<HTMLElement> =>
  screen.findByRole('region', { name: 'Epic summary' });

describe('epic pill and filter', () => {
  it('[web-139] [web-410] against a server that cannot create an epic without a task, the pill shows only for a project that has an epic and offers no New epic', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();

    await chooseProject(user, 'Bravo');
    await waitFor(() => expect(screen.queryByText('Home chore')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();

    await chooseProject(user, 'Alpha');
    await user.click(await screen.findByRole('button', { name: 'Epic: All epics' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: NEW_EPIC })).not.toBeInTheDocument();
  });

  it('[web-139] picking an epic narrows the cards and the choice is kept as a project and epic id pair only', async () => {
    const first = render();
    await screen.findByRole('button', { name: /^Project: / });
    await chooseProject(first.user, 'Alpha');
    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    await chooseEpic(first.user, 'Launch');

    await waitFor(() => expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument());
    expect(screen.getByText('Launch needs me')).toBeInTheDocument();
    expect(screen.getByText('Launch todo')).toBeInTheDocument();
    expect(screen.queryByText('Alpha loose needs me')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Epic: Launch' })).toBeInTheDocument();

    const keys = Object.keys(localStorage).filter((key) => FILTER_KEY.test(key));
    expect(keys).toHaveLength(1);
    expect(localStorage.getItem(keys[0] ?? '')).toBe(`${PROJECT_ALPHA}:${EPIC_LAUNCH}`);
    expect(Object.keys(sessionStorage)).toEqual([]);
    first.unmount();

    render();
    expect(await screen.findByRole('button', { name: 'Epic: Launch' })).toBeInTheDocument();
    expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument();
  });

  it('[web-139] the menu lists All epics, open epics with what needs me and a collapsed Closed group', async () => {
    const { user } = render();
    await screen.findByRole('button', { name: /^Project: / });
    await chooseProject(user, 'Alpha');
    await user.click(await epicPill());
    const menu = await screen.findByRole('menu');

    const items = within(menu).getAllByRole('menuitem');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveAccessibleName('All epics');
    expect(items[1]).toHaveAccessibleName('Cleanup');
    expect(items[2]).toHaveAccessibleName('Launch 1 need you');
    expect(items[3]).toHaveAccessibleName('Closed · 1');
    expect(within(menu).queryByRole('menuitem', { name: /^Retired/ })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'All epics' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    await user.click(within(menu).getByRole('menuitem', { name: 'Closed · 1' }));
    await user.click(await within(menu).findByRole('menuitem', { name: 'Retired' }));
    expect(await screen.findByRole('button', { name: 'Epic: Retired' })).toBeInTheDocument();
  });

  it('[web-139] the Backlog and Closed pages follow the chosen epic', async () => {
    const { user } = await inAlphaWithLaunch();
    const main = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(main).getByRole('link', { name: /^Backlog/ }));
    expect(await screen.findByText('Launch parked')).toBeInTheDocument();
    expect(screen.getByText('Launch proposal')).toBeInTheDocument();
    expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument();

    await user.click(within(main).getByRole('link', { name: 'Closed' }));
    const closed = await screen.findByRole('list', { name: 'Closed tasks' });
    expect(
      within(closed)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Launch closed task']);
    expect(await screen.findByRole('button', { name: 'Epic: Launch' })).toBeInTheDocument();
  });

  it('[web-139] the navigation counts follow the chosen epic', async () => {
    const { user } = render();
    await screen.findByRole('button', { name: /^Project: / });
    await chooseProject(user, 'Alpha');
    expect(await screen.findByRole('link', { name: 'Board, 2 need you' })).toBeInTheDocument();

    await chooseEpic(user, 'Launch');
    expect(await screen.findByRole('link', { name: 'Board, 1 need you' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Backlog, 1 new proposals' })).toBeInTheDocument();
  });

  it('[web-139] a chosen epic deleted elsewhere falls back to all epics and leaves nothing stored', async () => {
    await inAlphaWithLaunch();
    expect(Object.keys(localStorage).filter((key) => FILTER_KEY.test(key))).toHaveLength(1);
    world.epicRows = world.epicRows.filter((row) => row.id !== EPIC_LAUNCH);
    world.push('changed');

    expect(await screen.findByRole('button', { name: 'Epic: All epics' })).toBeInTheDocument();
    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    expect(Object.keys(localStorage).filter((key) => FILTER_KEY.test(key))).toEqual([]);
  });

  it('[web-139] with the epic list failing every card shows, the counts are not narrowed, no pill or strip renders and the choice is kept', async () => {
    const first = await inAlphaWithLaunch();
    first.unmount();
    world.failEpicList = true;
    const asked = world.epicLists;
    render();

    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    await waitFor(() => expect(world.epicLists).toBeGreaterThan(asked));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByText('Launch todo')).toBeInTheDocument();
    expect(screen.getByText('Alpha loose needs me')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Board, 2 need you' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Epic summary' })).not.toBeInTheDocument();
    expect(Object.keys(localStorage).filter((key) => FILTER_KEY.test(key))).toHaveLength(1);
  });

  it('[web-139] while the epic list loads nothing is narrowed and the filter, pill and strip arrive together when it lands', async () => {
    const first = await inAlphaWithLaunch();
    first.unmount();
    world.epicListDelayMs = 400;
    render();

    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Board, 2 need you' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Epic summary' })).not.toBeInTheDocument();

    expect(await screen.findByRole('button', { name: 'Epic: Launch' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'Board, 1 need you' })).toBeInTheDocument();
    expect(await strip()).toBeInTheDocument();
  });

  it('[web-139] against a server without epics no control renders and no request asks for them', async () => {
    world.features = ['projects'];
    const { user } = render();
    await screen.findByRole('button', { name: /^Project: / });
    await chooseProject(user, 'Alpha');
    await screen.findByText('Cleanup todo');
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Epic summary' })).not.toBeInTheDocument();
    expect(world.taskLists.some((path) => path.includes('withEpic'))).toBe(false);
  });
});

const NEW_EPIC = 'New epic…';

const offerEpicsWithoutTask = (): void => {
  world.features = ['projects', 'epics', 'epics-without-task'];
};

const newEpicDialog = (): Promise<HTMLElement> => screen.findByRole('dialog', { name: 'New epic' });

const epicCreates = () => world.writes.filter((write) => write.path === createClientEpicRoute.path);

describe('New epic from the header', () => {
  it('[web-410] a project with no epic shows the pill, and the epic created from its last item is sent with the project alone and chosen', async () => {
    offerEpicsWithoutTask();
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Bravo');
    await user.click(await screen.findByRole('button', { name: 'Epic: All epics' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['All epics', NEW_EPIC]);
    expect(menu.querySelectorAll('.mantine-Menu-divider')).toHaveLength(1);

    await user.click(within(menu).getByRole('menuitem', { name: NEW_EPIC }));
    const dialog = await newEpicDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Add an epic icon' }));
    await user.click(await within(dialog).findByRole('button', { name: /🚀/ }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Payments{Enter}');

    expect(await screen.findByRole('button', { name: 'Epic: Payments' })).toBeInTheDocument();
    expect(within(await strip()).getByText('Payments')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'New epic' })).not.toBeInTheDocument();
    const [write] = epicCreates();
    expect(write?.body.projectId).toBe(PROJECT_BRAVO);
    expect(write?.body).not.toHaveProperty('taskId');
    expect(
      await open(
        await OWNER_KEYS,
        bindings.epicName(String(write?.body.id)),
        String(write?.body.name),
      ),
    ).toBe('Payments');
    expect(
      await open(
        await OWNER_KEYS,
        bindings.epicIcon(String(write?.body.id)),
        String(write?.body.icon),
      ),
    ).toBe('🚀');
  });

  it('[web-410] New epic is the last item after the epics, and All projects shows no pill', async () => {
    offerEpicsWithoutTask();
    const { user } = render();
    await screen.findByText('Home chore');
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();
    await chooseProject(user, 'Alpha');
    await user.click(await epicPill());
    const menu = await screen.findByRole('menu');

    expect(within(menu).getAllByRole('menuitem').at(-1)).toHaveAccessibleName(NEW_EPIC);
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(5);
  });
});

describe('the header menu with every epic closed', () => {
  it('[web-410] puts one divider between All epics and the Closed group', async () => {
    offerEpicsWithoutTask();
    world.epicRows = world.epicRows.filter((row) => row.closed);
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Alpha');
    await user.click(await epicPill());
    const menu = await screen.findByRole('menu');

    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['All epics', 'Closed · 1', NEW_EPIC]);
    expect(menu.querySelectorAll('.mantine-Menu-divider')).toHaveLength(2);
  });
});

describe('epic summary strip', () => {
  it('[web-140] counts each status of the epic, leaves out the empty ones and links Backlog to its page', async () => {
    const { user } = await inAlphaWithLaunch();
    const summary = await strip();

    const counts = within(summary).getByRole('list', { name: 'Tasks by status' });
    expect(
      within(counts)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Needs me1', 'Running1', 'Todo1', 'Backlog2', 'Done1']);
    expect(within(counts).queryByText('Waiting')).not.toBeInTheDocument();

    const link = within(counts).getByRole('link', { name: /^Backlog/ });
    expect(link).toHaveAttribute('href', '/backlog');
    expect(within(counts).queryAllByRole('link')).toHaveLength(1);

    await user.click(link);
    expect(await screen.findByText('Launch parked')).toBeInTheDocument();
  });

  it('[web-140] Close epic turns into Reopen in the same place and the filter stays', async () => {
    const { user } = await inAlphaWithLaunch();
    const actions = within(await strip()).getByRole('group', { name: 'Epic actions' });
    const last = (): HTMLElement => within(actions).getAllByRole('button').at(-1) as HTMLElement;
    expect(within(actions).getAllByRole('button')[0]).toHaveAccessibleName('Delete epic');
    expect(last()).toHaveAccessibleName('Close epic');

    await user.click(last());
    await waitFor(() => expect(last()).toHaveAccessibleName('Reopen'));
    expect(world.writes.map((write) => write.path)).toContain(closeClientEpicRoute.path);
    expect(world.epicRows.find((row) => row.id === EPIC_LAUNCH)?.closed).toBe(true);
    expect(within(await strip()).getByText('Closed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Epic: Launch' })).toBeInTheDocument();
    expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument();

    await user.click(last());
    await waitFor(() => expect(last()).toHaveAccessibleName('Close epic'));
    expect(world.epicRows.find((row) => row.id === EPIC_LAUNCH)?.closed).toBe(false);
  });

  it('[web-140] Delete epic asks first, then resets the filter and leaves the tasks on the board', async () => {
    const { user } = await inAlphaWithLaunch();
    await user.click(within(await strip()).getByRole('button', { name: 'Delete epic' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete epic' });
    expect(
      within(dialog).getByText(
        'Launch is removed. Its tasks stay where they are and leave the epic.',
      ),
    ).toBeInTheDocument();
    expect(world.epicRows).toHaveLength(3);
    await user.click(within(dialog).getByRole('button', { name: 'Delete epic' }));

    expect(await screen.findByRole('button', { name: 'Epic: All epics' })).toBeInTheDocument();
    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    expect(screen.getByText('Launch todo')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Epic summary' })).not.toBeInTheDocument();
    expect(world.writes.map((write) => write.path)).toContain(deleteClientEpicRoute.path);
  });

  it('[web-140] renames in place with Enter, restores the name on Escape and sends the name sealed', async () => {
    const { user } = await inAlphaWithLaunch();
    const summary = await strip();

    await user.click(within(summary).getByRole('button', { name: 'Rename epic' }));
    const field = within(summary).getByRole('textbox', { name: 'Epic name' });
    expect(field).toHaveValue('Launch');
    await user.clear(field);
    await user.type(field, 'Discarded{Escape}');
    expect(within(summary).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(summary).getByText('Launch')).toBeInTheDocument();
    expect(world.writes.filter((write) => write.path === updateClientEpicRoute.path)).toEqual([]);

    await user.click(within(summary).getByRole('button', { name: 'Rename epic' }));
    const again = within(summary).getByRole('textbox', { name: 'Epic name' });
    await user.clear(again);
    await user.type(again, 'Go live{Enter}');

    expect(await screen.findByRole('button', { name: 'Epic: Go live' })).toBeInTheDocument();
    const write = world.writes.find((entry) => entry.path === updateClientEpicRoute.path);
    expect(String(write?.body.name)).not.toContain('Go live');
    expect(
      await open(await OWNER_KEYS, bindings.epicName(EPIC_LAUNCH), String(write?.body.name)),
    ).toBe('Go live');
  });

  it('[web-140] [web-346] [web-347] a failed rename keeps the input open with what was typed and says what failed and why beside it', async () => {
    const { user } = await inAlphaWithLaunch();
    const summary = await strip();
    world.failEpicWrites = true;

    await user.click(within(summary).getByRole('button', { name: 'Rename epic' }));
    const field = within(summary).getByRole('textbox', { name: 'Epic name' });
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    const alert = await within(summary).findByRole('alert');
    expect(alert).toHaveTextContent(
      'The epic could not be renamed. The server could not finish the request.',
    );
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(within(summary).getByRole('textbox', { name: 'Epic name' })).toHaveValue('Go live');
    expect(world.epicRows.find((row) => row.id === EPIC_LAUNCH)?.name).toBe('Launch');
    expect(toastOf()).toHaveTextContent(
      'The epic could not be renamed. The server could not finish the request.',
    );
  });

  it('[web-230] [web-346] a failed icon change, close and reopen say so beside the strip and in a toast', async () => {
    const { user } = await inAlphaWithLaunch();
    const summary = await strip();
    world.failEpicWrites = true;

    await user.click(within(summary).getByRole('button', { name: 'Change icon for Launch' }));
    await user.click(await screen.findByRole('button', { name: 'No icon' }));
    const iconFailed = 'The icon could not be changed. The server could not finish the request.';
    expect(await inPlace(iconFailed)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(iconFailed);

    await user.click(within(summary).getByRole('button', { name: 'Close epic' }));
    const closeFailed = 'The epic could not be closed. The server could not finish the request.';
    expect(await inPlace(closeFailed)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(closeFailed);

    world.failEpicWrites = false;
    await user.click(within(summary).getByRole('button', { name: 'Close epic' }));
    await within(summary).findByRole('button', { name: 'Reopen' });
    world.failEpicWrites = true;
    await user.click(within(summary).getByRole('button', { name: 'Reopen' }));
    const reopenFailed = 'The epic could not be reopened. The server could not finish the request.';
    expect(await inPlace(reopenFailed)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(reopenFailed);
  });

  it('[web-230] [web-346] a failed delete keeps the confirmation open with the sentence and raises it in a toast', async () => {
    const { user } = await inAlphaWithLaunch();
    world.failEpicWrites = true;
    await user.click(within(await strip()).getByRole('button', { name: 'Delete epic' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete epic' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete epic' }));

    const sentence = 'The epic could not be deleted. The server could not finish the request.';
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-230] [web-346] [web-347] a failed rename on a phone shows the sentence in the sheet and in a toast', async () => {
    media.phone = true;
    const { user } = await inAlphaWithLaunch();
    world.failEpicWrites = true;
    await user.click(within(await strip()).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const sheet = await screen.findByRole('dialog', { name: 'Rename epic' });
    const field = within(sheet).getByRole('textbox', { name: 'Epic name' });
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    const sentence = 'The epic could not be renamed. The server could not finish the request.';
    const alert = await within(sheet).findByRole('alert');
    expect(alert).toHaveTextContent(sentence);
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-140] focus returns to the Rename button after Enter and after Escape', async () => {
    const { user } = await inAlphaWithLaunch();
    const summary = await strip();

    await user.click(within(summary).getByRole('button', { name: 'Rename epic' }));
    await user.type(within(summary).getByRole('textbox', { name: 'Epic name' }), 'X{Escape}');
    expect(within(summary).getByRole('button', { name: 'Rename epic' })).toHaveFocus();

    await user.click(within(summary).getByRole('button', { name: 'Rename epic' }));
    const field = within(summary).getByRole('textbox', { name: 'Epic name' });
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');
    await waitFor(() =>
      expect(within(summary).getByRole('button', { name: 'Rename epic' })).toHaveFocus(),
    );
  });

  it('[web-140] on a phone focus returns to More when the rename or icon dialog closes', async () => {
    media.phone = true;
    const { user } = await inAlphaWithLaunch();
    const more = within(await strip()).getByRole('button', { name: 'More' });

    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    await screen.findByRole('dialog', { name: 'Rename epic' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(more).toHaveFocus());

    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: 'Change icon' }));
    await user.click(await screen.findByRole('button', { name: 'No icon' }));
    await waitFor(() => expect(more).toHaveFocus());

    await user.click(more);
    await screen.findByRole('menu');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(more).toHaveFocus());
  });

  it('[web-140] changes the icon from the same picker the task icon uses', async () => {
    const { user } = await inAlphaWithLaunch();
    const summary = await strip();
    await user.click(within(summary).getByRole('button', { name: 'Change icon for Launch' }));
    await user.click(await screen.findByRole('button', { name: 'No icon' }));

    await waitFor(() =>
      expect(world.epicRows.find((row) => row.id === EPIC_LAUNCH)?.icon).toBeNull(),
    );
  });
});

const TASK_OPEN = '99999999-9999-4999-8999-999999999991';
const TASK_RETIRED = '99999999-9999-4999-8999-999999999992';
const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;

const epicRow = (): Promise<HTMLElement> => screen.findByRole('combobox', { name: /^Epic: / });

const readyEpicRow = async (name: string): Promise<HTMLElement> => {
  const pill = await screen.findByRole('combobox', { name });
  await waitFor(() => expect(pill).toBeEnabled());
  return pill;
};

describe('the epic row on the task page', () => {
  it('[web-141] sits right after Project, lists No epic and the project open epics and sets the epic on pick', async () => {
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate',
      status: 'todo',
      overrides: inAlpha(null),
    });
    const { user } = render(`/tasks/${TASK_OPEN}`);

    const project = await screen.findByRole('combobox', { name: 'Project: Alpha' });
    const row = await readyEpicRow('Epic: No epic');
    expect(project.compareDocumentPosition(row) & FOLLOWING).toBeTruthy();
    expect(row.compareDocumentPosition(screen.getByRole('combobox', { name: /^Model: / }))).toBe(
      FOLLOWING,
    );
    expect(
      world.requests.some(
        (request) => request.includes(getClientTaskRoute.path) && request.includes('withEpic=true'),
      ),
    ).toBe(true);

    await user.click(row);
    const options = within(await screen.findByRole('listbox', { name: 'Epic' })).getAllByRole(
      'option',
    );
    expect(options.slice(0, 3).map((option) => option.textContent)).toEqual([
      'No epic',
      'Cleanup',
      '🚀Launch',
    ]);
    expect(options).toHaveLength(4);
    expect(options[3]).toHaveTextContent(NEW_EPIC);

    await user.click(options[2] as HTMLElement);
    expect(await screen.findByRole('combobox', { name: 'Epic: Launch' })).toBeInTheDocument();
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(world.epicChanges).toEqual([{ id: TASK_OPEN, epicId: EPIC_LAUNCH }]);

    await user.click(screen.getByRole('combobox', { name: 'Epic: Launch' }));
    await user.click(await screen.findByRole('option', { name: 'No epic' }));
    await screen.findByRole('combobox', { name: 'Epic: No epic' });
    expect(world.epicChanges.at(-1)).toEqual({ id: TASK_OPEN, epicId: null });
  });

  it('[web-141] offers a closed epic only while it is the current value', async () => {
    await world.seed({
      id: TASK_RETIRED,
      title: 'Retired work',
      status: 'todo',
      overrides: inAlpha(EPIC_RETIRED),
    });
    const { user } = render(`/tasks/${TASK_RETIRED}`);

    await user.click(await screen.findByRole('combobox', { name: 'Epic: Retired · closed' }));
    expect(await screen.findByRole('option', { name: 'Retired · closed' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.click(screen.getByRole('option', { name: 'Cleanup' }));
    await screen.findByRole('combobox', { name: 'Epic: Cleanup' });

    await user.click(screen.getByRole('combobox', { name: 'Epic: Cleanup' }));
    await screen.findByRole('option', { name: 'Launch' });
    expect(screen.queryByRole('option', { name: /Retired/ })).not.toBeInTheDocument();
  });

  it('[web-141] on a direct load the row is there from the first render with its pill disabled until the epic list arrives', async () => {
    world.epicListDelayMs = 300;
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate',
      status: 'todo',
      overrides: inAlpha(null),
    });
    render(`/tasks/${TASK_OPEN}`);

    const loading = await screen.findByRole('combobox', { name: 'Epic: No epic' });
    expect(loading).toBeDisabled();
    await waitFor(() => expect(loading).toBeEnabled());
  });

  it('[web-141] a refused set keeps the old value and says so beside the row', async () => {
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate',
      status: 'todo',
      overrides: inAlpha(null),
    });
    const { user } = render(`/tasks/${TASK_OPEN}`);
    await user.click(await readyEpicRow('Epic: No epic'));
    world.failCommand = setEpicClientTaskRoute.path;
    await user.click(await screen.findByRole('option', { name: 'Launch' }));
    expect(await inPlace('Not saved. Try again.')).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent('Not saved. Try again.');
    expect(screen.getByRole('combobox', { name: 'Epic: No epic' })).toBeInTheDocument();
  });

  it('[web-141] against a server without epics the row is absent and no request asks for it', async () => {
    world.features = ['projects'];
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate',
      status: 'todo',
      overrides: inAlpha(null),
    });
    render(`/tasks/${TASK_OPEN}`);

    await screen.findByRole('combobox', { name: 'Project: Alpha' });
    await screen.findByRole('combobox', { name: /^Model: / });
    expect(screen.queryByRole('combobox', { name: /^Epic: / })).not.toBeInTheDocument();
    expect(world.requests.some((request) => request.includes('withEpic'))).toBe(false);
  });
});

describe('New epic from the task page', () => {
  const pickNewEpic = async (user: UserEvent, row: string): Promise<HTMLElement> => {
    await user.click(await readyEpicRow(row));
    await user.click(await screen.findByRole('option', { name: NEW_EPIC }));
    return newEpicDialog();
  };

  it('[web-412] New epic sends the task with the typed name, and the row reads the epic and says Saved', async () => {
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate rollout',
      status: 'todo',
      overrides: inAlpha(null),
    });
    const { user } = render(`/tasks/${TASK_OPEN}`);
    await user.click(await readyEpicRow('Epic: No epic'));
    expect(screen.queryByRole('option', { name: /Make this task/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: NEW_EPIC }));
    const dialog = await newEpicDialog();
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('');
    expect(within(dialog).getByText('This task and its follow-ups join it.')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Payments{Enter}');

    expect(await screen.findByRole('combobox', { name: 'Epic: Payments' })).toBe(await epicRow());
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    const [write] = epicCreates();
    expect(write?.body.taskId).toBe(TASK_OPEN);
    expect(write?.body).not.toHaveProperty('projectId');
    expect(
      await open(
        await OWNER_KEYS,
        bindings.epicName(String(write?.body.id)),
        String(write?.body.name),
      ),
    ).toBe('Payments');
    expect(write?.body.icon).toBeNull();
  });

  it('[web-412] a task already in an epic is told it moves, and never reads Unknown epic while the epic list is slower than the task', async () => {
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate rollout',
      status: 'todo',
      overrides: inAlpha(EPIC_LAUNCH),
    });
    const { user } = render(`/tasks/${TASK_OPEN}`);
    const dialog = await pickNewEpic(user, 'Epic: Launch');
    expect(
      within(dialog).getByText('This task and its follow-ups move to it.'),
    ).toBeInTheDocument();

    const seen: string[] = [];
    const watch = new MutationObserver(() => {
      const label = document
        .querySelector('[role="combobox"][aria-label^="Epic: "]')
        ?.getAttribute('aria-label');
      if (label !== null && label !== undefined && seen.at(-1) !== label) seen.push(label);
    });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
    world.epicListDelayMs = 600;
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Payments{Enter}');
    await waitFor(() => expect(epicCreates()).toHaveLength(1));
    world.push('changed');

    await screen.findByRole('combobox', { name: 'Epic: Payments' });
    watch.disconnect();
    expect(seen).not.toContain('Epic: Unknown epic');
    expect(seen.at(-1)).toBe('Epic: Payments');
  });

  it('[web-413] Create epic waits for a name, and a refusal keeps the dialog open with the name and the sentence under it', async () => {
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate',
      status: 'todo',
      overrides: inAlpha(null),
    });
    const { user } = render(`/tasks/${TASK_OPEN}`);
    const dialog = await pickNewEpic(user, 'Epic: No epic');
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    const create = within(dialog).getByRole('button', { name: 'Create epic' });
    expect(create).toBeDisabled();
    await user.type(name, '   ');
    expect(create).toBeDisabled();
    await user.type(name, 'Payments');
    expect(create).toBeEnabled();

    world.failEpicWrites = true;
    await user.click(create);

    const sentence = 'The epic could not be created. The server could not finish the request.';
    await waitFor(() => expect(name).toHaveAccessibleDescription(sentence));
    expect(toastOf()).toHaveTextContent(sentence);
    expect(name).toHaveValue('   Payments');
    expect(create).toBeEnabled();
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    expect(world.epicRows).toHaveLength(3);
  });
});

describe('the epic in New task', () => {
  const openNewTask = async (user: UserEvent): Promise<HTMLElement> => {
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Prompt' }), 'Ship the rollout');
    return dialog;
  };

  const openMore = async (user: UserEvent, dialog: HTMLElement): Promise<void> => {
    await user.click(within(dialog).getByRole('button', { name: 'More options' }));
  };

  const created = async (
    user: UserEvent,
    dialog: HTMLElement,
  ): Promise<Record<string, unknown>> => {
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() =>
      expect(world.writes.some((entry) => entry.path === createClientTaskRoute.path)).toBe(true),
    );
    return world.writes.find((entry) => entry.path === createClientTaskRoute.path)?.body ?? {};
  };

  it('[web-142] preselects the epic chosen in the header, names it in the collapsed summary and sends its id', async () => {
    const { user } = await inAlphaWithLaunch();
    const dialog = await openNewTask(user);

    expect(within(dialog).getByText('Epic Launch')).toBeInTheDocument();
    await openMore(user, dialog);
    expect(within(dialog).getByRole('combobox', { name: 'Epic: Launch' })).toBeInTheDocument();

    expect((await created(user, dialog)).epicId).toBe(EPIC_LAUNCH);
  });

  it('[web-142] preselects a closed epic chosen in the header, marks it closed and keeps offering it after another is picked', async () => {
    const { user } = await inAlphaWithLaunch();
    await user.click(await epicPill());
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Closed · 1' }));
    await user.click(await within(menu).findByRole('menuitem', { name: 'Retired' }));
    await screen.findByRole('button', { name: 'Epic: Retired' });

    const dialog = await openNewTask(user);
    expect(within(dialog).getByText('Epic Retired')).toBeInTheDocument();
    await openMore(user, dialog);
    await user.click(within(dialog).getByRole('combobox', { name: 'Epic: Retired · closed' }));
    expect(await screen.findByRole('option', { name: 'Retired · closed' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.click(screen.getByRole('option', { name: 'Cleanup' }));
    await within(dialog).findByRole('combobox', { name: 'Epic: Cleanup' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Epic: Cleanup' }));
    await screen.findByRole('option', { name: 'Launch' });
    expect(screen.getByRole('option', { name: 'Retired · closed' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Cleanup' }));

    expect((await created(user, dialog)).epicId).toBe(EPIC_CLEANUP);
  });

  it('[web-142] in a project whose only epic is closed the pill stays after No epic, keeps focus and lets the owner go back to it', async () => {
    const SHELVED = '55555555-5555-4555-8555-555555555559';
    world.epicRows.push({
      id: SHELVED,
      projectId: PROJECT_BRAVO,
      name: 'Shelved',
      icon: null,
      closed: true,
    });
    const { user } = render();
    await screen.findByRole('button', { name: /^Project: / });
    await chooseProject(user, 'Bravo');
    await user.click(await epicPill());
    const menu = await screen.findByRole('menu');
    await user.click(await within(menu).findByRole('menuitem', { name: /^Closed/ }));
    await user.click(await within(menu).findByRole('menuitem', { name: 'Shelved' }));
    await screen.findByRole('button', { name: 'Epic: Shelved' });

    const dialog = await openNewTask(user);
    await openMore(user, dialog);
    await user.click(within(dialog).getByRole('combobox', { name: 'Epic: Shelved · closed' }));
    await user.click(await screen.findByRole('option', { name: 'No epic' }));

    const pill = await within(dialog).findByRole('combobox', { name: 'Epic: No epic' });
    expect(pill).toHaveFocus();
    await user.click(pill);
    await user.click(await screen.findByRole('option', { name: 'Shelved · closed' }));
    await within(dialog).findByRole('combobox', { name: 'Epic: Shelved · closed' });

    expect((await created(user, dialog)).epicId).toBe(SHELVED);
  });

  it('[web-142] sends the closed epic chosen in the header', async () => {
    const { user } = await inAlphaWithLaunch();
    await user.click(await epicPill());
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Closed · 1' }));
    await user.click(await within(menu).findByRole('menuitem', { name: 'Retired' }));
    await screen.findByRole('button', { name: 'Epic: Retired' });

    const dialog = await openNewTask(user);
    expect((await created(user, dialog)).epicId).toBe(EPIC_RETIRED);
  });

  it('[web-142] sends no epic after No epic is picked', async () => {
    const { user } = await inAlphaWithLaunch();
    const dialog = await openNewTask(user);
    await openMore(user, dialog);
    await user.click(within(dialog).getByRole('combobox', { name: 'Epic: Launch' }));
    const none = await screen.findByRole('option', { name: 'No epic' });
    expect(screen.queryByRole('option', { name: NEW_EPIC })).not.toBeInTheDocument();
    await user.click(none);
    await within(dialog).findByRole('combobox', { name: 'Epic: No epic' });

    expect(await created(user, dialog)).not.toHaveProperty('epicId');
  });

  const createEpicFrom = async (
    user: UserEvent,
    dialog: HTMLElement,
    pill: string,
  ): Promise<void> => {
    await openMore(user, dialog);
    await user.click(within(dialog).getByRole('combobox', { name: pill }));
    await user.click(await screen.findByRole('option', { name: NEW_EPIC }));
    await user.type(
      within(await newEpicDialog()).getByRole('textbox', { name: 'Name' }),
      'Payments{Enter}',
    );
    await within(dialog).findByRole('combobox', { name: 'Epic: Payments' });
  };

  it('[web-411] the field shows with no epic, and an epic created there is picked and sent with the prompt kept and no task made on the way', async () => {
    offerEpicsWithoutTask();
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Bravo');
    await epicPill();
    const dialog = await openNewTask(user);

    await createEpicFrom(user, dialog, 'Epic: No epic');

    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue('Ship the rollout');
    expect(world.writes.map((write) => write.path)).toEqual([createClientEpicRoute.path]);
    const [epic] = epicCreates();
    expect(epic?.body.projectId).toBe(PROJECT_BRAVO);
    expect((await created(user, dialog)).epicId).toBe(epic?.body.id);
  });

  it('[web-411] New task closing on its own takes the open New epic dialog with it', async () => {
    offerEpicsWithoutTask();
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      if (String(input).includes(createClientTaskRoute.path)) await held;
      return world.fetch(input, init);
    });
    const { user } = renderApp({ path: '/', check: world.check, clock: frozenClock });
    await screen.findByText('Home chore');
    await chooseProject(user, 'Bravo');
    await epicPill();
    const dialog = await openNewTask(user);
    await openMore(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Epic: No epic' }));
    await user.click(await screen.findByRole('option', { name: NEW_EPIC }));
    await newEpicDialog();

    release();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New epic' })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole('button', { name: 'New task' }));

    await screen.findByRole('dialog', { name: 'New task' });
    expect(screen.queryByRole('dialog', { name: 'New epic' })).not.toBeInTheDocument();
  });

  it('[web-411] changing to a project with no epic leaves the field there, reading No epic', async () => {
    offerEpicsWithoutTask();
    const { user } = await inAlphaWithLaunch();
    const dialog = await openNewTask(user);
    await openMore(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Bravo' }));

    expect(
      await within(dialog).findByRole('combobox', { name: 'Epic: No epic' }),
    ).toBeInTheDocument();
  });

  it('[web-411] closing New task keeps the epic and leaves the choice in the header alone', async () => {
    offerEpicsWithoutTask();
    const { user } = await inAlphaWithLaunch();
    const dialog = await openNewTask(user);
    await createEpicFrom(user, dialog, 'Epic: Launch');

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument(),
    );

    await user.click(await screen.findByRole('button', { name: 'Epic: Launch' }));
    expect(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Payments' }),
    ).toBeInTheDocument();
  });

  it('[web-142] changing the project in the dialog drops the epic and it does not come back', async () => {
    const { user } = await inAlphaWithLaunch();
    const dialog = await openNewTask(user);
    await openMore(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Bravo' }));
    await waitFor(() =>
      expect(within(dialog).queryByRole('combobox', { name: /^Epic: / })).not.toBeInTheDocument(),
    );

    await user.click(within(dialog).getByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Alpha' }));
    expect(
      await within(dialog).findByRole('combobox', { name: 'Epic: No epic' }),
    ).toBeInTheDocument();

    const body = await created(user, dialog);
    expect(body.projectId).toBe(PROJECT_ALPHA);
    expect(body).not.toHaveProperty('epicId');
  });

  it('[web-142] a stored epic choice preselects nothing while the epic list fails', async () => {
    const first = await inAlphaWithLaunch();
    first.unmount();
    world.failEpicList = true;
    const asked = world.epicLists;
    const { user } = render();
    await screen.findByText('Cleanup todo');
    await waitFor(() => expect(world.epicLists).toBeGreaterThan(asked));
    const dialog = await openNewTask(user);

    expect(within(dialog).queryByText('Epic Launch')).not.toBeInTheDocument();
    expect(await created(user, dialog)).not.toHaveProperty('epicId');
  });

  it('[web-142] a stored epic choice sends nothing against a server that no longer lists epics', async () => {
    const first = await inAlphaWithLaunch();
    first.unmount();
    world.features = ['projects'];
    const { user } = render();
    const dialog = await openNewTask(user);
    await openMore(user, dialog);

    expect(within(dialog).queryByRole('combobox', { name: /^Epic: / })).not.toBeInTheDocument();
    expect(await created(user, dialog)).not.toHaveProperty('epicId');
  });
});
