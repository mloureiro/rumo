import {
  closeClientEpicRoute,
  createClientEpicRoute,
  createClientTaskRoute,
  deleteClientEpicRoute,
  getClientTaskRoute,
  listClientTasksRoute,
  setEpicClientTaskRoute,
  updateClientEpicRoute,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CREATE_TIMEOUT_MS } from '../src/auth/api.js';
import { advance } from './silent-server.js';

import { OWNER_KEYS, frozenClock, type SeedTask } from './board-world.js';
import { inPlace, toastOf } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import {
  chooseEpic,
  chooseProject,
  closeScope,
  column,
  openScope,
  pickRow,
  scopePill,
} from './scope.js';
import { media } from './setup.js';
import { REFERENCE_GAP_MS, RELOAD_GAP_MS } from '../src/tasks/live-reload.js';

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

// A change that leaves the task list identical waits out the rest of the read at the stream's opening.
const pastTheRest = () =>
  act(async () => void (await vi.advanceTimersByTimeAsync(REFERENCE_GAP_MS + RELOAD_GAP_MS)));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (path = '/', fetch = world.fetch) => {
  vi.stubGlobal('fetch', fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const scopeNaming = (...parts: string[]): Promise<HTMLElement> =>
  screen.findByRole('button', { name: `Scope: localhost, ${parts.join(', ')}` });

const openEpics = async (user: UserEvent, project: string): Promise<HTMLElement> =>
  column(await openScope(user), `Epic · ${project}`);

const rowNames = async (inColumn: HTMLElement): Promise<(string | null)[]> => {
  await within(inColumn).findByRole('button', { name: 'All epics' });
  return within(inColumn)
    .getAllByRole('button')
    .map((row) => row.getAttribute('aria-label'));
};

const pickClosedEpic = async (user: UserEvent, project: string, name: string): Promise<void> => {
  const epics = await openEpics(user, project);
  await user.click(await within(epics).findByRole('button', { name: /^Closed/ }));
  await pickRow(user, epics, name);
  await scopeNaming(project, name);
};

const inAlphaWithLaunch = async (path = '/', fetch = world.fetch) => {
  const app = render(path, fetch);
  await chooseProject(app.user, 'Alpha');
  await chooseEpic(app.user, 'Launch');
  return app;
};

const epicLine = async (): Promise<HTMLElement> =>
  screen.findByRole('region', { name: 'Chosen epic' });

describe('epic pill and filter', () => {
  it('[web-139] [web-410] against a server that cannot create an epic without a task, the column offers no New epic', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Bravo');
    await waitFor(() => expect(screen.queryByText('Home chore')).not.toBeInTheDocument());
    expect(await rowNames(await openEpics(user, 'Bravo'))).toEqual(['All epics']);
    await closeScope(user);

    await chooseProject(user, 'Alpha');
    const epics = await openEpics(user, 'Alpha');
    expect(await rowNames(epics)).not.toContain(NEW_EPIC);
  });

  it('[web-139] picking an epic narrows the cards and the choice is kept as a project and epic id pair only', async () => {
    const first = render();
    await scopePill();
    await chooseProject(first.user, 'Alpha');
    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    await chooseEpic(first.user, 'Launch');

    await waitFor(() => expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument());
    expect(screen.getByText('Launch needs me')).toBeInTheDocument();
    expect(screen.getByText('Launch todo')).toBeInTheDocument();
    expect(screen.queryByText('Alpha loose needs me')).not.toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Launch' }),
    ).toBeInTheDocument();

    const keys = Object.keys(localStorage).filter((key) => FILTER_KEY.test(key));
    expect(keys).toHaveLength(1);
    expect(localStorage.getItem(keys[0] ?? '')).toBe(`${PROJECT_ALPHA}:${EPIC_LAUNCH}`);
    expect(Object.keys(sessionStorage)).toEqual([]);
    first.unmount();

    render();
    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Launch' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument();
  });

  it('[web-139] the menu lists All epics, open epics with what needs me and a collapsed Closed group', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Alpha');
    const epics = await openEpics(user, 'Alpha');

    expect(await rowNames(epics)).toEqual([
      'All epics',
      'Cleanup, 1 open task',
      expect.stringMatching(/^Launch, \d+ open tasks, 1 need you, 1 new proposal$/),
      'Closed · 1',
    ]);
    expect(within(epics).queryByRole('button', { name: /^Retired/ })).not.toBeInTheDocument();
    expect(within(epics).getByRole('button', { name: 'All epics' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    await user.click(within(epics).getByRole('button', { name: 'Closed · 1' }));
    await pickRow(user, epics, 'Retired');
    expect(await scopeNaming('Alpha', 'Retired')).toBeInTheDocument();
  });

  it('[web-139] the List page follows the chosen epic, its closed tasks included', async () => {
    const { user } = await inAlphaWithLaunch();
    const main = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(main).getByRole('link', { name: 'List' }));
    expect(await screen.findByText('Launch parked')).toBeInTheDocument();
    expect(screen.getByText('Launch proposal')).toBeInTheDocument();
    expect(await screen.findByText('Launch closed task')).toBeInTheDocument();
    expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Launch' }),
    ).toBeInTheDocument();
  });

  it('[web-139] a chosen epic deleted elsewhere falls back to all epics and leaves nothing stored', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await inAlphaWithLaunch();
    expect(Object.keys(localStorage).filter((key) => FILTER_KEY.test(key))).toHaveLength(1);
    world.epicRows = world.epicRows.filter((row) => row.id !== EPIC_LAUNCH);
    await pastTheRest();
    world.push('changed');
    await pastTheRest();

    expect(await scopeNaming('Alpha')).toBeInTheDocument();
    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    expect(Object.keys(localStorage).filter((key) => FILTER_KEY.test(key))).toEqual([]);
  });

  it('[web-139] with the epic list failing every card shows, no epic line renders, the column says so and the choice is kept', async () => {
    const first = await inAlphaWithLaunch();
    first.unmount();
    world.failEpicList = true;
    const asked = world.epicLists;
    const { user } = render();

    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    await waitFor(() => expect(world.epicLists).toBeGreaterThan(asked));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByText('Launch todo')).toBeInTheDocument();
    expect(screen.getByText('Alpha loose needs me')).toBeInTheDocument();
    expect(await scopeNaming('Alpha')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chosen epic' })).not.toBeInTheDocument();
    expect(Object.keys(localStorage).filter((key) => FILTER_KEY.test(key))).toHaveLength(1);
    expect(await within(await openEpics(user, 'Alpha')).findByRole('alert')).toHaveTextContent(
      'The epics could not be loaded.',
    );
  });

  it('[web-139] while the epic list loads nothing is narrowed and the filter, pill and epic line arrive together when it lands', async () => {
    const first = await inAlphaWithLaunch();
    first.unmount();
    world.epicListDelayMs = 400;
    render();

    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Scope: localhost, Alpha, Launch' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chosen epic' })).not.toBeInTheDocument();

    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Launch' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument());
    expect(await epicLine()).toBeInTheDocument();
  });

  it('[web-139] against a server without epics no control renders and no request asks for them', async () => {
    world.features = ['projects'];
    const { user } = render();
    await scopePill();
    await chooseProject(user, 'Alpha');
    await screen.findByText('Cleanup todo');
    const menu = await openScope(user);
    expect(within(menu).queryByRole('region', { name: /^Epic/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chosen epic' })).not.toBeInTheDocument();
    expect(world.taskLists.some((path) => path.includes('withEpic'))).toBe(false);
  });
});

const NEW_EPIC = 'New epic…';

const offerEpicsWithoutTask = (): void => {
  world.features = ['projects', 'epics', 'epics-without-task'];
};

const NEW_EPIC_DIALOG = /^New epic/;

const newEpicDialog = (project?: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', {
    name: project === undefined ? NEW_EPIC_DIALOG : `New epic in ${project}`,
  });

const epicCreates = () => world.writes.filter((write) => write.path === createClientEpicRoute.path);

describe('New epic from the header', () => {
  it('[web-410] a project with no epic shows the pill, and the epic created from its last item is sent with the project alone and chosen', async () => {
    offerEpicsWithoutTask();
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Bravo');
    const epics = await openEpics(user, 'Bravo');
    expect(await rowNames(epics)).toEqual(['All epics', NEW_EPIC]);

    await user.click(within(epics).getByRole('button', { name: NEW_EPIC }));
    const dialog = await newEpicDialog('Bravo');
    await user.click(within(dialog).getByRole('button', { name: 'Add an epic icon' }));
    await user.click(await within(dialog).findByRole('button', { name: /🚀/ }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Payments{Enter}');

    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Bravo, Payments' }),
    ).toBeInTheDocument();
    expect(await epicLine()).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: NEW_EPIC_DIALOG })).not.toBeInTheDocument();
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

  it.each([
    ['answer-lost', 'The connection to the server was lost.'],
    ['never-answers', 'The server took too long to answer.'],
  ] as const)(
    '[web-674] an epic create with %s is sent again with the same id and the form closes',
    async (fate, reason) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      offerEpicsWithoutTask();
      world.answerFates.set(createClientEpicRoute.path, fate);
      const { user } = render();
      await screen.findByText('Home chore');
      await chooseProject(user, 'Bravo');
      await user.click(
        within(await openEpics(user, 'Bravo')).getByRole('button', { name: NEW_EPIC }),
      );
      const dialog = await newEpicDialog();
      await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Payments{Enter}');
      await waitFor(() => expect(epicCreates()).toHaveLength(1));
      if (fate === 'never-answers') await advance(CREATE_TIMEOUT_MS);
      await waitFor(() =>
        expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription(
          `${reason} The epic may have been created. Trying again will not make a second one.`,
        ),
      );

      await user.click(within(dialog).getByRole('button', { name: 'Create epic' }));

      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'New epic' })).not.toBeInTheDocument(),
      );
      const [first, second] = epicCreates();
      expect(second?.body.id).toBe(first?.body.id);
    },
  );

  it('[web-410] New epic is the last item after the epics, and All projects offers none', async () => {
    offerEpicsWithoutTask();
    const { user } = render();
    await screen.findByText('Home chore');
    const menu = await openScope(user);
    expect(await column(menu, 'Epic')).toHaveTextContent('Choose a project to see its epics.');
    expect(within(menu).queryByRole('button', { name: NEW_EPIC })).not.toBeInTheDocument();
    await closeScope(user);
    await chooseProject(user, 'Alpha');

    const names = await rowNames(await openEpics(user, 'Alpha'));
    expect(names.at(-1)).toBe(NEW_EPIC);
    expect(names).toHaveLength(5);
  });
});

describe('the header menu with every epic closed', () => {
  it('[web-410] keeps All epics, the Closed group and New epic', async () => {
    offerEpicsWithoutTask();
    world.epicRows = world.epicRows.filter((row) => row.closed);
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Alpha');

    expect(await rowNames(await openEpics(user, 'Alpha'))).toEqual([
      'All epics',
      'Closed · 1',
      NEW_EPIC,
    ]);
  });
});
const rootUnder = async (rootId: string, closed = false): Promise<void> => {
  await world.seed({
    id: rootId,
    title: 'Plan the launch',
    status: 'done',
    icon: '🧭',
    overrides: { ...inAlpha(EPIC_LAUNCH), closed },
  });
  for (const task of world.tasks) {
    if (task.epicId === EPIC_LAUNCH && task.id !== rootId) task.parentId = rootId;
  }
};

const epicUpdates = () => world.writes.filter((write) => write.path === updateClientEpicRoute.path);

const launchRow = () => world.epicRows.find((row) => row.id === EPIC_LAUNCH);

const opened = async (name: string): Promise<string> =>
  open(await OWNER_KEYS, bindings.epicName(EPIC_LAUNCH), name);

const holdable = () => {
  const gates = new Map<string, Promise<void>>();
  return {
    fetch: vi.fn(async (input: string | URL, init?: RequestInit) => {
      for (const [path, gate] of gates) if (String(input).includes(path)) await gate;
      return world.fetch(input, init);
    }),
    hold: (path: string): (() => void) => {
      let open = (): void => undefined;
      gates.set(
        path,
        new Promise<void>((resolve) => {
          open = resolve;
        }),
      );
      return () => {
        gates.delete(path);
        open();
      };
    },
  };
};

const settle = (): Promise<void> =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

const startRename = async (user: UserEvent): Promise<HTMLInputElement> => {
  await user.click(within(await epicLine()).getByRole('button', { name: 'Rename' }));
  return within(await epicLine()).getByRole<HTMLInputElement>('textbox', { name: 'Epic name' });
};

const actionNames = async (): Promise<(string | null)[]> =>
  within(within(await epicLine()).getByRole('group', { name: 'Epic actions' }))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);

describe('the epic line', () => {
  it('[web-566] Board and List show the root task link and the three actions, never the epic name, icon or project', async () => {
    await rootUnder('r0');
    const { user } = await inAlphaWithLaunch();
    const link = await within(await epicLine()).findByRole('link', { name: 'Plan the launch' });
    expect(link).toHaveAttribute('href', '/tasks/r0');
    expect(link).toHaveAttribute('title', 'Plan the launch');
    expect(await actionNames()).toEqual(['Rename', 'Delete', 'Close epic']);
    expect((await epicLine()).textContent).not.toMatch(/Alpha|🚀|Launch(?! )/);

    const main = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(main).getByRole('link', { name: 'List' }));
    expect(
      await within(await epicLine()).findByRole('link', { name: 'Plan the launch' }),
    ).toBeInTheDocument();
  });

  it('[web-699] the line links the task the server keeps as the root, and Details marks that task alone', async () => {
    world.features = [...world.features, 'epic-root'];
    Object.assign(world.epicRows.find((row) => row.id === EPIC_LAUNCH) ?? {}, { rootTaskId: 'l3' });
    const { user } = await inAlphaWithLaunch();
    const link = await within(await epicLine()).findByRole('link', { name: 'Launch todo' });
    expect(link).toHaveAttribute('href', '/tasks/l3');

    await user.click(link);
    expect(
      await screen.findByRole('combobox', { name: 'Epic: Launch (root)' }),
    ).toBeInTheDocument();
  });

  it('[web-566] with no single root the line holds the actions alone', async () => {
    await inAlphaWithLaunch();
    expect(await screen.findByText('Launch todo')).toBeInTheDocument();
    const line = await epicLine();
    expect(within(line).queryByRole('link')).not.toBeInTheDocument();
    expect(within(line).queryByText('Root task')).not.toBeInTheDocument();
    expect(await actionNames()).toEqual(['Rename', 'Delete', 'Close epic']);
  });

  it('[web-566] without an epic chosen neither Board nor List has the line', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    expect(screen.queryByRole('region', { name: 'Chosen epic' })).not.toBeInTheDocument();
    const main = screen.getByRole('navigation', { name: 'Main' });
    await user.click(within(main).getByRole('link', { name: 'List' }));
    expect(await screen.findByText('Launch parked')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chosen epic' })).not.toBeInTheDocument();
  });

  it('[web-566] a closed root is linked while Closed is still a bar', async () => {
    await rootUnder('r0', true);
    await inAlphaWithLaunch();
    expect(
      await within(await epicLine()).findByRole('link', { name: 'Plan the launch' }),
    ).toHaveAttribute('href', '/tasks/r0');
  });

  it('[web-567] saves the name and the icon picked in Rename in one sealed request', async () => {
    const { user } = await inAlphaWithLaunch();
    const field = await startRename(user);
    expect(field).toHaveValue('Launch');
    expect(field).toHaveFocus();
    await user.click(
      within(await epicLine()).getByRole('button', { name: 'Change icon for Launch' }),
    );
    await user.click(await screen.findByRole('button', { name: 'No icon' }));
    expect(epicUpdates()).toEqual([]);
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Go live' }),
    ).toBeInTheDocument();
    const [write, ...others] = epicUpdates();
    expect(others).toEqual([]);
    expect(write?.body.icon).toBeNull();
    expect(await opened(String(write?.body.name))).toBe('Go live');
    await waitFor(async () =>
      expect(within(await epicLine()).getByRole('button', { name: 'Rename' })).toHaveFocus(),
    );
  });

  it.each(['Cancel', 'Escape'])(
    '[web-567] %s restores the name and the icon and sends nothing',
    async (way) => {
      const { user } = await inAlphaWithLaunch();
      const field = await startRename(user);
      const picker = () =>
        within(screen.getByRole('region', { name: 'Chosen epic' })).getByRole('button', {
          name: 'Change icon for Launch',
        });
      await user.click(picker());
      await user.click(await screen.findByRole('button', { name: 'No icon' }));
      await user.clear(field);
      await user.type(field, 'Discarded');
      if (way === 'Cancel') {
        await user.click(within(await epicLine()).getByRole('button', { name: 'Cancel' }));
      } else {
        await user.type(field, '{Escape}');
      }

      expect(within(await epicLine()).queryByRole('textbox')).not.toBeInTheDocument();
      expect(within(await epicLine()).getByRole('button', { name: 'Rename' })).toHaveFocus();
      expect(epicUpdates()).toEqual([]);
      expect(await startRename(user)).toHaveValue('Launch');
      expect(picker()).toHaveTextContent('🚀');
    },
  );

  it('[web-567] Escape in the icon picker closes only the picker', async () => {
    const { user } = await inAlphaWithLaunch();
    await startRename(user);
    const trigger = within(await epicLine()).getByRole('button', {
      name: 'Change icon for Launch',
    });
    await user.click(trigger);
    await screen.findByRole('button', { name: 'No icon' });
    await user.keyboard('{Escape}');

    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    expect(within(await epicLine()).getByRole('textbox', { name: 'Epic name' })).toHaveValue(
      'Launch',
    );
  });

  it('[web-567] a refetch while editing never replaces what was typed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = await inAlphaWithLaunch();
    const field = await startRename(user);
    await user.clear(field);
    await user.type(field, 'Half typed');
    const launch = launchRow();
    if (launch === undefined) throw new Error('no launch epic');
    launch.name = 'Renamed elsewhere';
    await pastTheRest();
    world.push('changed');
    await pastTheRest();

    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Renamed elsewhere' }),
    ).toBeInTheDocument();
    expect(within(await epicLine()).getByRole('textbox', { name: 'Epic name' })).toBe(field);
    expect(field).toHaveValue('Half typed');
  });

  it('[web-567] an empty name cannot be saved, and saving nothing changed sends nothing', async () => {
    const { user } = await inAlphaWithLaunch();
    const field = await startRename(user);
    await user.clear(field);
    const save = within(await epicLine()).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.type(field, ' Launch ');
    await user.click(save);

    expect(within(await epicLine()).queryByRole('textbox')).not.toBeInTheDocument();
    expect(epicUpdates()).toEqual([]);
  });

  it('[web-567] [web-346] [web-347] a failed save keeps the editor open with what was typed, the sentence under it and a toast', async () => {
    const { user } = await inAlphaWithLaunch();
    world.failEpicWrites = true;
    const field = await startRename(user);
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    const sentence = 'The epic could not be renamed. The server could not finish the request.';
    const alert = await within(await epicLine()).findByRole('alert');
    expect(alert).toHaveTextContent(sentence);
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(field).toHaveValue('Go live');
    expect(field).toHaveFocus();
    expect(launchRow()?.name).toBe('Launch');
    expect(toastOf()).toHaveTextContent(sentence);

    await user.click(within(await epicLine()).getByRole('button', { name: 'Cancel' }));
    expect(within(await epicLine()).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('[web-567] [web-230] a save of the icon alone that fails says the icon could not be changed', async () => {
    const { user } = await inAlphaWithLaunch();
    world.failEpicWrites = true;
    await startRename(user);
    await user.click(
      within(await epicLine()).getByRole('button', { name: 'Change icon for Launch' }),
    );
    await user.click(await screen.findByRole('button', { name: 'No icon' }));
    await user.click(within(await epicLine()).getByRole('button', { name: 'Save' }));

    const sentence = 'The icon could not be changed. The server could not finish the request.';
    expect(await inPlace(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-567] while a save is in flight nothing can cancel it, retype it or send it again', async () => {
    const gates = holdable();
    const { user } = await inAlphaWithLaunch('/', gates.fetch);
    const release = gates.hold(updateClientEpicRoute.path);
    const field = await startRename(user);
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    const line = await epicLine();
    expect(within(line).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await user.type(field, '{Escape}');
    expect(field).toBeInTheDocument();
    await user.type(field, ' soon{Enter}');
    expect(field).toHaveValue('Go live');
    fireEvent.submit(field.closest('form') as HTMLFormElement);
    release();

    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Go live' }),
    ).toBeInTheDocument();
    await settle();
    expect(epicUpdates()).toHaveLength(1);
  });

  it('[web-567] a close that ends while a later save is in flight leaves the save locked', async () => {
    const gates = holdable();
    const { user } = await inAlphaWithLaunch('/', gates.fetch);
    const releaseClose = gates.hold(closeClientEpicRoute.path);
    await user.click(within(await epicLine()).getByRole('button', { name: 'Close epic' }));
    const releaseSave = gates.hold(updateClientEpicRoute.path);
    const field = await startRename(user);
    await user.clear(field);
    await user.type(field, 'Go live{Enter}');

    releaseClose();
    await waitFor(() => expect(launchRow()?.closed).toBe(true));
    await settle();
    const line = await epicLine();
    expect(within(line).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    releaseSave();
    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha, Go live' }),
    ).toBeInTheDocument();
  });

  it('[web-568] Close epic turns into Reopen with the closed date and open count, and the filter stays', async () => {
    const { user } = await inAlphaWithLaunch();
    const button = (name: string) =>
      within(screen.getByRole('region', { name: 'Chosen epic' })).findByRole('button', { name });

    await user.click(await button('Close epic'));
    expect(await button('Reopen')).toHaveFocus();
    expect(launchRow()?.closed).toBe(true);
    const line = await epicLine();
    expect(within(line).getByText('Closed')).toBeInTheDocument();
    expect(await within(line).findByText(/^\S.* · 6 open$/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Scope: localhost, Alpha, Launch' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Cleanup todo')).not.toBeInTheDocument();

    await user.click(await button('Reopen'));
    expect(await button('Close epic')).toBeInTheDocument();
    expect(launchRow()?.closed).toBe(false);
    expect(within(await epicLine()).queryByText('Closed')).not.toBeInTheDocument();
  });

  it('[web-568] a closed epic with nothing open says so', async () => {
    const { user } = render();
    await screen.findByText('Home chore');
    await chooseProject(user, 'Alpha');
    await pickClosedEpic(user, 'Alpha', 'Retired');

    expect(await within(await epicLine()).findByText(/ · no open tasks$/)).toBeInTheDocument();
  });

  it('[web-568] a closed epic opens Closed and leaves the other columns as bars, only while it is chosen', async () => {
    const { user } = await inAlphaWithLaunch();
    expect(screen.getByRole('region', { name: 'Todo 1' })).toBeInTheDocument();

    await user.click(await within(await epicLine()).findByRole('button', { name: 'Close epic' }));

    expect(await screen.findByRole('region', { name: 'Closed 1' })).toHaveTextContent(
      'Launch closed task',
    );
    for (const name of [
      'Open Proposals and Backlog',
      'Open Todo',
      'Open Running',
      'Open Needs me',
      'Open Done',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'Open Todo' }));
    expect(screen.getByRole('region', { name: 'Todo 1' })).toHaveTextContent('Launch todo');

    await user.click(await within(await epicLine()).findByRole('button', { name: 'Reopen' }));
    expect(await screen.findByRole('button', { name: 'Open Closed' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Needs me 1' })).toBeInTheDocument();
  });

  it('[web-568] on a phone a closed epic opens Closed and collapses the other sections', async () => {
    media.phone = true;
    const { user } = await inAlphaWithLaunch();
    await user.click(await within(await epicLine()).findByRole('button', { name: 'Close epic' }));

    expect(await screen.findByText('Launch closed task')).toBeInTheDocument();
    expect(screen.queryByText('Launch todo')).toBeNull();
    const todo = within(screen.getByRole('region', { name: 'Todo 1' }));
    await user.click(todo.getByRole('button', { name: /Todo/ }));
    expect(await todo.findByText('Launch todo')).toBeInTheDocument();
  });

  it('[web-569] on a phone the actions are named icons and a closed epic keeps its mark without the date', async () => {
    media.phone = true;
    const { user } = await inAlphaWithLaunch();
    const line = await epicLine();
    for (const name of ['Rename', 'Delete', 'Close epic']) {
      expect(within(line).getByRole('button', { name })).toHaveTextContent('');
    }

    await user.click(within(line).getByRole('button', { name: 'Close epic' }));
    await within(line).findByRole('button', { name: 'Reopen' });
    expect(within(line).getByText('Closed')).toBeInTheDocument();
    expect(within(line).queryByText(/ open/)).not.toBeInTheDocument();
  });

  it('[web-568] Delete asks first, then resets the filter to all epics and leaves the tasks', async () => {
    const { user } = await inAlphaWithLaunch();
    await user.click(within(await epicLine()).getByRole('button', { name: 'Delete' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete epic' });
    expect(
      within(dialog).getByText(
        'Launch is removed. Its tasks stay where they are and leave the epic.',
      ),
    ).toBeInTheDocument();
    expect(world.epicRows).toHaveLength(3);
    await user.click(within(dialog).getByRole('button', { name: 'Delete epic' }));

    expect(
      await screen.findByRole('button', { name: 'Scope: localhost, Alpha' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Cleanup todo')).toBeInTheDocument();
    expect(screen.getByText('Launch todo')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chosen epic' })).not.toBeInTheDocument();
    expect(world.writes.map((write) => write.path)).toContain(deleteClientEpicRoute.path);
    await waitFor(async () => expect(await scopePill()).toHaveFocus());
  });

  const deleteWhileBoardRefetches = async () => {
    const gates = holdable();
    const app = await inAlphaWithLaunch('/', gates.fetch);
    await app.user.click(within(await epicLine()).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete epic' });
    const release = gates.hold(listClientTasksRoute.path);
    await app.user.click(within(dialog).getByRole('button', { name: 'Delete epic' }));
    await scopeNaming('Alpha');
    return { ...app, release };
  };

  it('[web-568] an epic chosen while the board refetches after Delete stays chosen', async () => {
    const { user, release } = await deleteWhileBoardRefetches();
    await chooseEpic(user, 'Cleanup');
    release();
    await settle();

    expect(await scopeNaming('Alpha', 'Cleanup')).toBeInTheDocument();
  });

  it('[web-568] the scope pill takes focus after Delete when the line left before the board refetched', async () => {
    const { release } = await deleteWhileBoardRefetches();
    release();

    await waitFor(async () => expect(await scopePill()).toHaveFocus());
  });

  it('[web-230] [web-346] a failed close and reopen say so under the line and in a toast', async () => {
    const { user } = await inAlphaWithLaunch();
    const button = (name: string) =>
      within(screen.getByRole('region', { name: 'Chosen epic' })).findByRole('button', { name });
    world.failEpicWrites = true;

    await user.click(await button('Close epic'));
    const closeFailed = 'The epic could not be closed. The server could not finish the request.';
    expect(await inPlace(closeFailed)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(closeFailed);

    world.failEpicWrites = false;
    await user.click(await button('Close epic'));
    await button('Reopen');
    world.failEpicWrites = true;
    await user.click(await button('Reopen'));
    const reopenFailed = 'The epic could not be reopened. The server could not finish the request.';
    expect(await inPlace(reopenFailed)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(reopenFailed);
  });

  it('[web-230] [web-346] a failed delete keeps the confirmation open with the sentence and raises it in a toast', async () => {
    const { user } = await inAlphaWithLaunch();
    world.failEpicWrites = true;
    await user.click(within(await epicLine()).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete epic' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete epic' }));

    const sentence = 'The epic could not be deleted. The server could not finish the request.';
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);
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

  it('[web-634] a closed task that its epic starts from is marked too', async () => {
    await world.seed({
      id: TASK_RETIRED,
      title: 'Retired work',
      status: 'done',
      overrides: { ...inAlpha(EPIC_RETIRED), closed: true },
    });
    render(`/tasks/${TASK_RETIRED}`);
    expect(
      await screen.findByRole('combobox', { name: 'Epic: Retired · closed (root)' }),
    ).toBeInTheDocument();
  });

  it('[web-634] only the task the epic starts from is marked as its root', async () => {
    await world.seed({
      id: TASK_OPEN,
      title: 'Orchestrate',
      status: 'todo',
      overrides: inAlpha(EPIC_CLEANUP),
    });
    world.parentOf.set('c1', TASK_OPEN);
    Object.assign(world.tasks.find((task) => task.id === 'c1') ?? {}, { parentId: TASK_OPEN });
    const { user } = render(`/tasks/${TASK_OPEN}`);
    expect(
      await screen.findByRole('combobox', { name: 'Epic: Cleanup (root)' }),
    ).toBeInTheDocument();

    const details = screen.getByRole('complementary', { name: 'Details' });
    await user.click(await within(details).findByRole('link', { name: 'Cleanup todo' }));
    expect(await screen.findByRole('heading', { name: 'Cleanup todo' })).toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: 'Epic: Cleanup' })).toBeInTheDocument();
  });

  it('[web-141] offers a closed epic only while it is the current value', async () => {
    await world.seed({
      id: TASK_RETIRED,
      title: 'Retired work',
      status: 'todo',
      overrides: inAlpha(EPIC_RETIRED),
    });
    const { user } = render(`/tasks/${TASK_RETIRED}`);

    await user.click(
      await screen.findByRole('combobox', { name: 'Epic: Retired · closed (root)' }),
    );
    expect(await screen.findByRole('option', { name: 'Retired · closed' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await user.click(screen.getByRole('option', { name: 'Cleanup' }));
    await screen.findByRole('combobox', { name: /^Epic: Cleanup/ });
    await screen.findByText('Saved');

    await user.click(screen.getByRole('combobox', { name: /^Epic: Cleanup/ }));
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
    const dialog = await newEpicDialog('Alpha');
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('');
    expect(within(dialog).getByText('This task and its follow-ups join it.')).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Payments{Enter}');

    expect(await screen.findByRole('combobox', { name: 'Epic: Payments (root)' })).toBe(
      await epicRow(),
    );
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

    await screen.findByRole('combobox', { name: 'Epic: Payments (root)' });
    watch.disconnect();
    expect(seen.join()).not.toContain('Unknown epic');
    expect(seen.at(-1)).toBe('Epic: Payments (root)');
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

    const sentence =
      'The server could not finish the request. The epic may have been created. Trying again will not make a second one.';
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

    expect(within(dialog).getByText('Epic: Launch')).toBeInTheDocument();
    await openMore(user, dialog);
    expect(within(dialog).getByRole('combobox', { name: 'Epic: Launch' })).toBeInTheDocument();

    expect((await created(user, dialog)).epicId).toBe(EPIC_LAUNCH);
  });

  it('[web-142] preselects a closed epic chosen in the header, marks it closed and keeps offering it after another is picked', async () => {
    const { user } = await inAlphaWithLaunch();
    await pickClosedEpic(user, 'Alpha', 'Retired');

    const dialog = await openNewTask(user);
    expect(within(dialog).getByText('Epic: Retired')).toBeInTheDocument();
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
    await screen.findByText('Home chore');
    await chooseProject(user, 'Bravo');
    await pickClosedEpic(user, 'Bravo', 'Shelved');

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
    await pickClosedEpic(user, 'Alpha', 'Retired');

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
    await user.click(await within(dialog).findByRole('combobox', { name: pill }));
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
    await scopeNaming('Bravo');
    const dialog = await openNewTask(user);

    await createEpicFrom(user, dialog, 'Epic: No epic');

    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue('Ship the rollout');
    expect(world.writes.map((write) => write.path)).toEqual([createClientEpicRoute.path]);
    const [epic] = epicCreates();
    expect(epic?.body.projectId).toBe(PROJECT_BRAVO);
    expect((await created(user, dialog)).epicId).toBe(epic?.body.id);
  });

  it('[web-675] an epic created in New task is picked while the board list never answers', async () => {
    offerEpicsWithoutTask();
    let listHangs = false;
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) =>
      listHangs && String(input).includes(listClientTasksRoute.path)
        ? new Promise<Response>(() => undefined)
        : world.fetch(input, init),
    );
    const { user } = renderApp({ path: '/', check: world.check, clock: frozenClock });
    await screen.findByText('Home chore');
    await chooseProject(user, 'Bravo');
    await scopeNaming('Bravo');
    const dialog = await openNewTask(user);
    listHangs = true;
    world.epicListDelayMs = 300;

    await createEpicFrom(user, dialog, 'Epic: No epic');

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New epic' })).not.toBeInTheDocument(),
    );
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
    await scopeNaming('Bravo');
    const dialog = await openNewTask(user);
    await openMore(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await user.click(await within(dialog).findByRole('combobox', { name: 'Epic: No epic' }));
    await user.click(await screen.findByRole('option', { name: NEW_EPIC }));
    await newEpicDialog();

    release();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: NEW_EPIC_DIALOG })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole('button', { name: 'New task' }));

    await screen.findByRole('dialog', { name: 'New task' });
    expect(screen.queryByRole('dialog', { name: NEW_EPIC_DIALOG })).not.toBeInTheDocument();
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

    await scopeNaming('Alpha', 'Launch');
    const epics = await openEpics(user, 'Alpha');
    expect(within(epics).getByRole('button', { name: 'Payments' })).toBeInTheDocument();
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

    expect(within(dialog).queryByText('Epic: Launch')).not.toBeInTheDocument();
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
