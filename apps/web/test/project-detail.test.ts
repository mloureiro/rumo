import { act, screen, waitFor, within } from '@testing-library/react';
import type { DataRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock, hours, isoAt, minutes } from './board-world.js';
import { inPlace, rowOf, toastOf } from './page-helpers.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';
import { REFERENCE_GAP_MS, RELOAD_GAP_MS } from '../src/tasks/live-reload.js';
import { DIRECTORY_DOCS, DIRECTORY_REPO, PROJECT_HOME, PROJECT_WORK } from './task-world.js';

const NOTES = '99999999-9999-4999-8999-999999999991';
const PHOTOS = '99999999-9999-4999-8999-999999999992';
const PAGE = `/settings/projects/${PROJECT_WORK}`;

let world: PagesWorld;
let router: DataRouter;

const render = (path = PAGE) => {
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({ path, check: world.check, clock: frozenClock });
  router = view.router;
  return view;
};

const addButton = () => screen.findByRole('button', { name: 'Add directory' });

const openList = async (user: ReturnType<typeof render>['user']) => {
  await waitFor(async () => expect(await addButton()).toBeEnabled());
  await user.click(await addButton());
  return within(await screen.findByRole('listbox', { name: 'Add directory' }));
};

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'project-directories', 'machine-presence'];
  world.onlineWithinSeconds = 270;
  world.projects = [
    { id: PROJECT_HOME, name: 'Home' },
    { id: PROJECT_WORK, name: 'Work' },
  ];
  world.machines = [
    { name: 'mac-mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
    { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-hours(3)) },
  ];
  world.directories = [
    {
      id: DIRECTORY_REPO,
      path: '/work/rumo',
      machine: 'mac-mini',
      projectId: PROJECT_WORK,
      repo: 'github.com/acme/rumo',
      lastUsedAt: isoAt(-hours(2)),
    },
    { id: DIRECTORY_DOCS, path: '/work/docs', machine: 'laptop', projectId: PROJECT_WORK },
    {
      id: NOTES,
      path: '/work/notes',
      machine: 'mac-mini',
      projectId: PROJECT_HOME,
      repo: 'github.com/acme/notes',
    },
    { id: PHOTOS, path: '/work/photos', machine: 'laptop', projectId: PROJECT_HOME },
  ];
});

// A change that leaves the task list identical waits out the rest of the read at the stream's opening.
const pastTheRest = () =>
  act(async () => void (await vi.advanceTimersByTimeAsync(REFERENCE_GAP_MS + RELOAD_GAP_MS)));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Settings › Projects › project', () => {
  it('lists the directories of every machine with repository and last use, in machine order', async () => {
    render();

    const table = await screen.findByRole('table');
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3));
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole('cell')
          .slice(0, 4)
          .map((cell) => cell.textContent),
      );
    expect(rows).toEqual([
      ['laptopOffline', '/work/docs', '—', 'Never'],
      ['mac-mini', '/work/rumo', 'github.com/acme/rumo', '2 h ago'],
    ]);
    expect(within(table).getByText('Offline')).toBeInTheDocument();
    expect(
      within(table).getByRole('button', { name: 'Copy directory /work/docs' }),
    ).toBeInTheDocument();
    expect(world.directoryQueries.every((query) => query.get('withLastUsed') === 'true')).toBe(
      true,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Work' })).toBeInTheDocument();
  });

  it('names an incompatible CLI beside the machine of its folder', async () => {
    world.machines = [
      { name: 'mac-mini', clientStatus: 'incompatible', lastSeenAt: isoAt(-minutes(1)) },
      { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
    ];
    render();

    const rowAt = async (path: string) =>
      within((await screen.findByText(path)).closest('tr') as HTMLElement);
    expect(await (await rowAt('/work/rumo')).findByText('CLI incompatible')).toBeInTheDocument();
    expect((await rowAt('/work/docs')).queryByText(/incompatible|Offline/)).toBeNull();
  });

  it('[web-579] says a project with no directory waits, and still offers the other folders', async () => {
    world.directories = world.directories.filter((entry) => entry.projectId !== PROJECT_WORK);
    render();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No directory yet. New tasks in Work are blocked until it has one.',
    );
    expect(await screen.findByText(/^To add another folder, declare it/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    await waitFor(async () => expect(await addButton()).toBeEnabled());
  });

  it('[web-579] an archived project with no directory says so without the warning', async () => {
    world.directories = world.directories.filter((entry) => entry.projectId !== PROJECT_WORK);
    world.projects = [{ id: PROJECT_WORK, name: 'Work', archived: true }];
    render();

    expect(await screen.findByText('No directory.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-274] Add directory offers the folders of other projects grouped by machine, with their project and repository, and none already here', async () => {
    const { user } = render();

    const list = await openList(user);
    const groups = list.getAllByRole('group');
    expect(groups.map((group) => group.textContent)).toEqual([
      expect.stringContaining('mac-mini'),
      expect.stringContaining('laptop'),
    ]);
    expect(within(groups[0] as HTMLElement).getByText('online')).toBeInTheDocument();
    expect(within(groups[1] as HTMLElement).getByText(/offline, last seen/)).toBeInTheDocument();
    expect(list.getAllByRole('option').map((option) => option.textContent)).toEqual([
      '/work/notesIn Home · github.com/acme/notes',
      '/work/photosIn Home',
    ]);
    expect(list.queryByText('/work/rumo')).toBeNull();
    expect(screen.getByText(/Not listed\? Declare it on its machine/)).toBeInTheDocument();
  });

  it('[web-274] a folder of an archived project says so, and a machine that failed to load shows its note in place of options', async () => {
    world.projects = [
      { id: PROJECT_HOME, name: 'Home', archived: true },
      { id: PROJECT_WORK, name: 'Work' },
    ];
    world.failingMachines.add('laptop');
    const { user } = render();

    const list = await openList(user);
    expect(list.getByText('In Home (archived) · github.com/acme/notes')).toBeInTheDocument();
    expect(list.getByText('Its directories could not be loaded.')).toBeInTheDocument();
    expect(list.queryByText('/work/photos')).toBeNull();
  });

  it('[web-275] picking a folder moves it into the project at once, announces it and returns focus to Add directory', async () => {
    const { user } = render();

    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));

    await waitFor(() =>
      expect(world.directoryMoves).toEqual([{ id: NOTES, projectId: PROJECT_WORK }]),
    );
    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('/work/notes')).toBeInTheDocument();
    expect((await screen.findByText('/work/notes added to Work.')).role).toBe('status');
    await waitFor(async () => expect(await addButton()).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('[web-275] a folder in use asks first, then moves with its tasks and schedules', async () => {
    world.directoryUse.set(NOTES, 'tasks');
    const { user } = render();

    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));

    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Move /work/notes to Work?')).toBeInTheDocument();
    expect(world.directoryMoves).toHaveLength(1);
    await user.click(dialog.getByRole('button', { name: 'Move with them' }));

    await waitFor(() => expect(world.directoryMoves).toHaveLength(2));
    expect(world.directoryMoves[1]).toEqual({
      id: NOTES,
      projectId: PROJECT_WORK,
      withUsers: true,
    });
    expect((await screen.findByText('/work/notes added to Work.')).role).toBe('status');
  });

  it('[web-275] cancelling the move confirmation returns focus to Add directory', async () => {
    world.directoryUse.set(NOTES, 'tasks');
    const { user } = render();

    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );

    await waitFor(async () => expect(await addButton()).toHaveFocus());
    expect(world.directoryMoves).toHaveLength(1);
  });

  it('[web-275] on a phone the move confirmation has no close button and the failure line sits under the head', async () => {
    media.width = 375;
    world.directoryUse.set(NOTES, 'tasks');
    const { user } = render();

    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Close dialog' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    world.directoryUse.delete(NOTES);
    world.failing.add('directory-move');
    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));
    const line = await inPlace(
      'The folder could not be added. The server could not finish the request.',
    );
    expect(line.closest('.rumo-settings-section-head')).toBeNull();
  });

  it('[web-275] [web-347] a running task refuses the move and the sentence shows with an icon under the head without a toast', async () => {
    world.directoryUse.set(NOTES, 'running');
    const { user } = render();

    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'A task in this folder is running. Move it when the task ends.',
    );
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(() => toastOf()).toThrow('no toast on screen');
    expect(within(screen.getByRole('table')).queryByText('/work/notes')).toBeNull();
  });

  it('[web-275] [web-392] another failure shows its reason in a line beside Add directory without a toast, and the next pick clears it', async () => {
    world.failing.add('directory-move');
    const { user } = render();

    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));

    const sentence = 'The folder could not be added. The server could not finish the request.';
    expect(await inPlace(sentence)).toHaveAttribute('role', 'alert');
    expect(() => toastOf()).toThrow('no toast on screen');

    world.failing.delete('directory-move');
    await user.click(await (await openList(user)).findByRole('option', { name: /\/work\/notes/ }));

    await waitFor(() => expect(screen.queryByText(sentence)).toBeNull());
  });

  it('[web-277] without an offered folder Add directory is disabled and the note says how to declare one', async () => {
    world.directories = [];
    render();

    expect(await screen.findByText(/No machine has declared a folder yet/)).toBeInTheDocument();
    expect(
      within(screen.getByText(/No machine has declared a folder yet/)).getByText('rumo dirs add'),
    ).toBeInTheDocument();
    expect(await addButton()).toBeDisabled();
  });

  it('[web-277] when every declared folder is already here the other note shows', async () => {
    world.directories = world.directories.filter((entry) => entry.projectId === PROJECT_WORK);
    render();

    expect(
      await screen.findByText(/Every folder your machines declared is in Work/),
    ).toBeInTheDocument();
    expect(await addButton()).toBeDisabled();
  });

  it('[web-277] with no machine Add directory is disabled and the note links to Machines', async () => {
    world.machines = [];
    world.directories = [];
    render();

    expect(await screen.findByRole('link', { name: 'Connect a machine first.' })).toHaveAttribute(
      'href',
      '/settings/machines',
    );
    expect(await addButton()).toBeDisabled();
  });

  it('[web-277] a folder declared while the page is open turns Add directory on and drops the note', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.directories = [];
    render();
    expect(await screen.findByText(/No machine has declared a folder yet/)).toBeInTheDocument();

    world.directories = [
      { id: NOTES, path: '/work/notes', machine: 'mac-mini', projectId: PROJECT_HOME },
    ];
    await pastTheRest();
    await act(async () => world.push('changed'));
    await pastTheRest();

    await waitFor(async () => expect(await addButton()).toBeEnabled());
    expect(screen.queryByText(/No machine has declared a folder yet/)).toBeNull();
  });

  it('keeps Add directory and hides Last used on a server without project directories', async () => {
    world.features = ['projects', 'directories', 'machine-presence'];
    const { user } = render();

    expect(await screen.findByText('/work/rumo')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Last used' })).toBeNull();
    expect(world.directoryQueries.every((query) => !query.has('withLastUsed'))).toBe(true);
    await user.click(await addButton());
    expect(await screen.findByRole('option', { name: /\/work\/notes/ })).toBeInTheDocument();
  });

  it('offers a retry when a machine failed to list and the table cannot be trusted', async () => {
    world.failingMachines.add('laptop');
    render();

    expect(await screen.findByText('The directories could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('does not call the project empty when the directories could not be loaded', async () => {
    world.failing.add('directories-list');
    render();

    expect(await screen.findByText('The directories could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText(/No directory yet/)).toBeNull();
  });

  it('says the project does not exist for an unknown id', async () => {
    render('/settings/projects/00000000-0000-4000-8000-000000000000');

    expect(await screen.findByText('No project with that id.')).toBeInTheDocument();
  });

  it('opens from the Projects list by its title, and shows the directory count', async () => {
    world.directories = world.directories.filter((entry) => entry.projectId === PROJECT_WORK);
    const { user } = render('/settings/projects');

    const row = within(await rowOf('Work'));
    await waitFor(() => expect(row.getByText('2 directories')).toBeInTheDocument());
    expect(within(await rowOf('Home')).getByText('No directory yet')).toBeInTheDocument();
    await user.click(row.getByRole('link', { name: 'Work' }));

    expect(router.state.location.pathname).toBe(PAGE);
  });

  it('opens from the Projects list by the Open button', async () => {
    const { user } = render('/settings/projects');

    await user.click(within(await rowOf('Work')).getByRole('link', { name: 'Open Work' }));

    expect(router.state.location.pathname).toBe(PAGE);
  });

  it('leaves the counts off a server without project directories', async () => {
    world.features = ['projects', 'directories'];
    render('/settings/projects');

    const row = within(await rowOf('Work'));
    expect(row.queryByText(/directories|No directory yet/)).toBeNull();
  });

  it('shows "‹ Projects" and the project name in the page on a phone', async () => {
    media.width = 375;
    render();

    const main = await screen.findByRole('main');
    expect(await within(main).findByRole('link', { name: 'Projects' })).toHaveAttribute(
      'href',
      '/settings/projects',
    );
    expect(within(main).getByRole('heading', { level: 1, name: 'Work' })).toBeInTheDocument();
  });
});
