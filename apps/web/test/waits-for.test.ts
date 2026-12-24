import { createClientTaskRoute } from '@rumo/contract';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { inPlace, toastOf } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';

const EPIC_LAUNCH = '55555555-5555-4555-8555-555555555551';
const EPIC_CLEANUP = '55555555-5555-4555-8555-555555555552';

let world: ProjectsWorld;

const inLaunch = { projectId: PROJECT_ALPHA, epicId: EPIC_LAUNCH };

const render = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

beforeEach(async () => {
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'epics', 'dependencies'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC_LAUNCH, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
    { id: EPIC_CLEANUP, projectId: PROJECT_ALPHA, name: 'Cleanup', icon: null, closed: false },
  ];
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: 't1', title: 'Ship the API', status: 'todo', overrides: inLaunch });
  await world.seed({ id: 'a1', title: 'Write the migration', status: 'todo', overrides: inLaunch });
  await world.seed({
    id: 'a2',
    title: 'Design the schema',
    status: 'running',
    overrides: inLaunch,
  });
  await world.seed({
    id: 'a3',
    title: 'Tidy the fixtures',
    status: 'backlog',
    overrides: { projectId: PROJECT_ALPHA, epicId: EPIC_CLEANUP },
  });
  await world.seed({
    id: 'a4',
    title: 'Loose chore',
    status: 'todo',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seed({ id: 'a5', title: 'Already released', status: 'done', overrides: inLaunch });
  await world.seed({ id: 'h1', title: 'Home chore', status: 'todo' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const rowOf = (): Promise<HTMLElement> => screen.findByRole('group', { name: 'Waits for tasks' });

const addButton = async (): Promise<HTMLElement> =>
  within(await rowOf()).findByRole('button', { name: 'Add task to wait for' });

const searchField = async (): Promise<HTMLElement> => {
  const search = await screen.findByRole('textbox', { name: 'Search tasks' });
  await waitFor(() => expect(search).toHaveFocus());
  return search;
};

const optionNames = (): string[] =>
  screen.getAllByRole('option').map((option) => option.textContent ?? '');

const pick = async (user: UserEvent, title: RegExp | string): Promise<void> => {
  await user.click(await addButton());
  await searchField();
  await user.click(await screen.findByRole('option', { name: title }));
};

const chipTitles = async (): Promise<string[]> =>
  within(await rowOf())
    .queryAllByRole('listitem')
    .filter((item) => within(item).queryByRole('button', { name: /^Stop waiting for / }) !== null)
    .map((item) => item.querySelector('[data-chip-title]')?.textContent ?? '');

describe('the Waits for row on the task page', () => {
  it('[web-146] sits right after Epic, with only Add for a task that waits for nothing', async () => {
    render('/tasks/t1');
    const row = await rowOf();
    const epic = await screen.findByRole('combobox', { name: /^Epic: / });
    expect(epic.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Waits for')).toBeInTheDocument();
    expect(await chipTitles()).toEqual([]);
    expect(within(row).getByRole('button', { name: 'Add task to wait for' })).toBeEnabled();
    expect(screen.queryByRole('group', { name: 'Waits for' })).not.toBeInTheDocument();
  });

  it('[web-146] shows a chip for every task waited for, met ones and one of another project included', async () => {
    world.dependencies.set('t1', ['a2', 'a5', 'h1']);
    render('/tasks/t1');
    await screen.findByRole('group', { name: 'Waits for' });
    expect(await chipTitles()).toEqual(['Design the schema', 'Home chore', 'Already released']);
  });

  it('[web-146] the picker groups its tasks as Launch and Elsewhere in Alpha and does not offer a task already a chip', async () => {
    world.dependencies.set('t1', ['a2']);
    const { user } = render('/tasks/t1');
    await screen.findByRole('group', { name: 'Waits for' });
    await user.click(await addButton());
    await searchField();

    const list = await screen.findByRole('listbox', { name: 'Tasks' });
    expect(within(list).getByRole('group', { name: 'Launch' })).toBeInTheDocument();
    expect(within(list).getByRole('group', { name: 'Elsewhere in Alpha' })).toBeInTheDocument();
    expect(
      within(list).queryByRole('option', { name: /^Design the schema/ }),
    ).not.toBeInTheDocument();
  });

  it('[web-146] a pick sends the old set plus the pick, shows the chip with the save mark and the header line follows', async () => {
    world.dependencies.set('t1', ['a2']);
    const { user } = render('/tasks/t1');
    await screen.findByRole('group', { name: 'Waits for' });
    await pick(user, /^Write the migration/);

    await waitFor(() =>
      expect(world.waitsForChanges).toEqual([{ id: 't1', waitsFor: ['a2', 'a1'] }]),
    );
    await waitFor(async () =>
      expect(await chipTitles()).toEqual(['Design the schema', 'Write the migration']),
    );
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    const line = await screen.findByRole('group', { name: 'Waits for' });
    expect(within(line).getByRole('link', { name: 'Write the migration' })).toBeInTheDocument();
    await waitFor(() => expect(addButton()).resolves.toHaveFocus());
  });

  it('[web-146] a chip remove sends the set without that task and keeps focus on the row', async () => {
    world.dependencies.set('t1', ['a2', 'a1']);
    const { user } = render('/tasks/t1');
    await screen.findByRole('group', { name: 'Waits for' });
    await user.click(
      within(await rowOf()).getByRole('button', { name: 'Stop waiting for Design the schema' }),
    );

    await waitFor(() => expect(world.waitsForChanges).toEqual([{ id: 't1', waitsFor: ['a1'] }]));
    await waitFor(async () => expect(await chipTitles()).toEqual(['Write the migration']));
    await waitFor(() => expect(addButton()).resolves.toHaveFocus());
  });

  it('[web-146] a refused cycle says which task already waits for this one and the chips keep their old value', async () => {
    world.dependencies.set('a1', ['t1']);
    world.dependencies.set('t1', ['a2']);
    const { user } = render('/tasks/t1');
    await screen.findByRole('group', { name: 'Waits for' });
    await pick(user, /^Write the migration/);

    expect(await inPlace('Write the migration already waits for this task.')).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent('Write the migration already waits for this task.');
    expect(await chipTitles()).toEqual(['Design the schema']);
    expect(world.waitsForChanges).toEqual([]);
    expect(world.dependencies.get('t1')).toEqual(['a2']);
  });

  it('[web-146] at twenty tasks Add is disabled and says why', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      const id = `m${index}`;
      ids.push(id);
      await world.seed({ id, title: `Blocker ${index}`, status: 'todo', overrides: inLaunch });
    }
    world.dependencies.set('t1', ids);
    const { user } = render('/tasks/t1');
    await screen.findByRole('group', { name: 'Waits for' });

    const add = await addButton();
    expect(add).toHaveAttribute('aria-disabled', 'true');
    await user.click(add);
    expect(screen.queryByRole('textbox', { name: 'Search tasks' })).not.toBeInTheDocument();
    expect(add).toHaveAttribute('title', 'A task can wait for twenty tasks at most.');
    expect(await rowOf()).toHaveTextContent('A task can wait for twenty tasks at most.');
  });

  it('[web-147] works with the keyboard alone: type, Enter picks the first entry, Escape closes and returns to Add', async () => {
    const { user } = render('/tasks/t1');
    await rowOf();
    (await addButton()).focus();
    await user.keyboard('{Enter}');
    await searchField();
    await user.keyboard('the');

    await waitFor(() =>
      expect(optionNames()).toEqual([
        'Write the migration',
        'Design the schema',
        'Tidy the fixtures',
      ]),
    );
    await user.keyboard('{Enter}');
    await waitFor(() => expect(world.waitsForChanges).toEqual([{ id: 't1', waitsFor: ['a1'] }]));

    await user.click(await addButton());
    await searchField();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(await addButton()).toHaveFocus();
    expect(world.waitsForChanges).toHaveLength(1);
  });

  it('[web-147] every opening starts with an empty search, the full list and the first entry highlighted', async () => {
    const { user } = render('/tasks/t1');
    await rowOf();
    await user.click(await addButton());
    await searchField();
    await user.keyboard('migra');
    await waitFor(() => expect(optionNames()).toEqual(['Write the migration']));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(world.waitsForChanges).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());

    await user.click(await addButton());
    const afterPick = await searchField();
    expect(afterPick).toHaveValue('');
    await waitFor(() =>
      expect(optionNames()).toEqual(['Design the schema', 'Tidy the fixtures', 'Loose chore']),
    );
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('data-combobox-selected', 'true');
    await user.keyboard('tid{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());

    await user.click(await addButton());
    expect(await searchField()).toHaveValue('');
    await waitFor(() =>
      expect(optionNames()).toEqual(['Design the schema', 'Tidy the fixtures', 'Loose chore']),
    );
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('data-combobox-selected', 'true');
  });

  it('[web-147] reopens on an empty search after a refused cycle', async () => {
    world.dependencies.set('a1', ['t1']);
    const { user } = render('/tasks/t1');
    await rowOf();
    await user.click(await addButton());
    await searchField();
    await user.keyboard('migra{Enter}');
    await screen.findAllByRole('alert');

    await user.click(await addButton());
    expect(await searchField()).toHaveValue('');
    await waitFor(() => expect(optionNames()).toContain('Write the migration'));
  });

  it('[web-147] Tab from the search closes the picker and moves on past Add, Shift+Tab lands on Add', async () => {
    await world.seed({
      id: 'f1',
      title: 'Forked API',
      status: 'todo',
      overrides: { ...inLaunch, forkOf: 'a1' },
    });
    const { user } = render('/tasks/f1');
    await rowOf();
    const add = await addButton();
    await user.click(add);
    await searchField();
    await user.keyboard('{Tab}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(add).not.toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.getAttribute('aria-label')).not.toBe('Tasks');

    await user.click(add);
    await searchField();
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(add).toHaveFocus();
  });

  it('[web-147] says so when nothing matches the query', async () => {
    const { user } = render('/tasks/t1');
    await rowOf();
    await user.click(await addButton());
    await searchField();
    await user.keyboard('zzz');

    expect(await screen.findByText('No task matches "zzz".')).toBeInTheDocument();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('[web-146] below 75em the Details tab holds the chips without another tap', async () => {
    media.width = 375;
    world.dependencies.set('t1', ['a2', 'a1']);
    render('/tasks/t1?tab=details');

    const chips = await screen.findByRole('group', { name: 'Waits for tasks' });
    await waitFor(() => expect(within(chips).getByText('Design the schema')).toBeInTheDocument());
    expect(within(chips).getByRole('img', { name: 'Running' })).toBeInTheDocument();
  });

  it('[web-146] a server without dependencies gets no row and no request for it', async () => {
    world.features = ['projects', 'epics'];
    world.dependencies.set('t1', ['a2']);
    render('/tasks/t1');
    await screen.findByRole('heading', { name: 'Ship the API' });
    await screen.findByRole('combobox', { name: /^Epic: / });

    expect(screen.queryByRole('group', { name: 'Waits for tasks' })).not.toBeInTheDocument();
    expect(world.waitsForChanges).toEqual([]);
  });
});

describe('the Waits for control in New task', () => {
  const openNewTask = async (user: UserEvent): Promise<HTMLElement> => {
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Prompt' }), 'Ship the rollout');
    await user.click(within(dialog).getByRole('button', { name: 'More options' }));
    return dialog;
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

  const chooseAlpha = async (user: UserEvent): Promise<void> => {
    await user.click(await screen.findByRole('button', { name: /^Project: / }));
    await user.click(
      await within(await screen.findByRole('menu')).findByRole('menuitem', { name: /^Alpha/ }),
    );
  };

  const addIn = async (user: UserEvent, dialog: HTMLElement, title: RegExp): Promise<void> => {
    await user.click(within(dialog).getByRole('button', { name: 'Add task to wait for' }));
    await searchField();
    await user.click(await screen.findByRole('option', { name: title }));
  };

  it('[web-148] sends the tasks picked as waitsFor, names them in the collapsed summary and shows them as chips', async () => {
    const { user } = render('/');
    await chooseAlpha(user);
    const dialog = await openNewTask(user);
    await addIn(user, dialog, /^Write the migration/);
    await addIn(user, dialog, /^Loose chore/);

    expect(
      within(dialog).getByRole('button', { name: 'Stop waiting for Write the migration' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'More options' }));
    expect(within(dialog).getByText('waits for 2')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'More options' }));

    expect((await created(user, dialog)).waitsFor).toEqual(['a1', 'a4']);
  });

  it('[web-148] sends no waitsFor when none is picked, and a removed pick is not sent', async () => {
    const { user } = render('/');
    await chooseAlpha(user);
    const dialog = await openNewTask(user);
    await addIn(user, dialog, /^Write the migration/);
    await user.click(
      within(dialog).getByRole('button', { name: 'Stop waiting for Write the migration' }),
    );

    expect(await created(user, dialog)).not.toHaveProperty('waitsFor');
  });

  it('[web-148] changing the project drops the picks, and a server without dependencies has no control', async () => {
    const { user } = render('/');
    await chooseAlpha(user);
    const dialog = await openNewTask(user);
    await addIn(user, dialog, /^Write the migration/);

    await user.click(within(dialog).getByRole('button', { name: /^Project: / }));
    const menu = await screen.findByRole('menu');
    const other = within(menu)
      .getAllByRole('menuitem')
      .find((item) => !/^Alpha/.test(item.textContent ?? ''));
    await user.click(other as HTMLElement);
    expect(
      within(dialog).queryByRole('button', { name: 'Stop waiting for Write the migration' }),
    ).not.toBeInTheDocument();
  });

  it('[web-148] a repeating task has no control because a schedule cannot wait for a task', async () => {
    const { user } = render('/');
    const dialog = await openNewTask(user);
    expect(
      within(dialog).getByRole('button', { name: 'Add task to wait for' }),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('radio', { name: 'Repeating' }));
    expect(
      within(dialog).queryByRole('button', { name: 'Add task to wait for' }),
    ).not.toBeInTheDocument();
  });

  it('[web-148] a server without dependencies shows no control', async () => {
    world.features = ['projects', 'epics'];
    const { user } = render('/');
    const dialog = await openNewTask(user);

    expect(
      within(dialog).queryByRole('button', { name: 'Add task to wait for' }),
    ).not.toBeInTheDocument();
  });
});
