import { closeClientEpicRoute, deleteClientEpicRoute, updateClientEpicRoute } from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock, type SeedTask } from './board-world.js';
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
  it('[web-139] the pill shows only for a chosen project that has an epic', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();

    await chooseProject(user, 'Bravo');
    await waitFor(() => expect(screen.queryByText('Home chore')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^Epic: / })).not.toBeInTheDocument();

    await chooseProject(user, 'Alpha');
    expect(await screen.findByRole('button', { name: 'Epic: All epics' })).toBeInTheDocument();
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
    expect(await screen.findByText('Launch closed task')).toBeInTheDocument();
    expect(screen.queryByText('Alpha loose closed')).not.toBeInTheDocument();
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

  it('[web-140] a failed rename keeps the input open with what was typed and the error beside it', async () => {
    const { user } = await inAlphaWithLaunch();
    const summary = await strip();
    world.failEpicWrites = true;

    await user.click(within(summary).getByRole('button', { name: 'Rename epic' }));
    const field = within(summary).getByRole('textbox', { name: 'Epic name' });
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    expect(await within(summary).findByRole('alert')).toHaveTextContent(
      'The epic could not be renamed. Try again.',
    );
    expect(within(summary).getByRole('textbox', { name: 'Epic name' })).toHaveValue('Go live');
    expect(world.epicRows.find((row) => row.id === EPIC_LAUNCH)?.name).toBe('Launch');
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

  it('[web-140] on a phone Rename opens a dialog that stays open until Enter and renames from it', async () => {
    media.phone = true;
    const { user } = await inAlphaWithLaunch();
    await user.click(within(await strip()).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    const dialog = await screen.findByRole('dialog', { name: 'Rename epic' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.getByRole('dialog', { name: 'Rename epic' })).toBeInTheDocument();
    const field = within(dialog).getByRole('textbox', { name: 'Epic name' });
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    await waitFor(() =>
      expect(world.epicRows.find((row) => row.id === EPIC_LAUNCH)?.name).toBe('Go live'),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Rename epic' })).not.toBeInTheDocument(),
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
