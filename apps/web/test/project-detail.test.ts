import {
  dismissRequestClientDirectoryRoute,
  listRequestsClientDirectoriesRoute,
  requestAddClientDirectoryRoute,
  type DirectoryRefusal,
} from '@rumo/contract';
import { bindings, open, seal } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import type { DataRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock, hours, isoAt, minutes } from './board-world.js';
import { json } from './fake-board.js';
import { rowOf, toastOf } from './page-helpers.js';
import { DISMISS_FAILED } from '../src/routes/settings/ProjectDirectoriesSection.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';
import { DIRECTORY_DOCS, DIRECTORY_REPO, PROJECT_HOME, PROJECT_WORK } from './task-world.js';

const PENDING = '99999999-9999-4999-8999-999999999991';
const REFUSED = '99999999-9999-4999-8999-999999999992';
const PAGE = `/settings/projects/${PROJECT_WORK}`;

interface StoredRequest {
  readonly id: string;
  readonly machine: string;
  readonly projectId: string;
  readonly path: string;
  readonly state: 'pending' | 'refused';
  readonly reason: DirectoryRefusal | null;
}

class ProjectWorld extends PagesWorld {
  readonly requestRows: StoredRequest[] = [];
  readonly requestQueries: URLSearchParams[] = [];
  readonly added: Record<string, unknown>[] = [];
  readonly dismissed: string[] = [];
  addFails: { status: number; code: string } | null = null;
  dismissFails = false;

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (method === 'GET' && path === listRequestsClientDirectoriesRoute.path) {
      const query = new URL(this.current.pathWithQuery, 'http://localhost').searchParams;
      this.requestQueries.push(query);
      const keys = await OWNER_KEYS;
      return json(200, {
        requests: await Promise.all(
          this.requestRows
            .filter(
              (row) => query.get('project') === null || row.projectId === query.get('project'),
            )
            .map(async (row) => ({
              ...row,
              path: await seal(keys, bindings.directoryPath(row.id), row.path),
              createdAt: isoAt(-minutes(1)),
            })),
        ),
      });
    }
    if (method === 'POST' && path === requestAddClientDirectoryRoute.path) {
      this.added.push(body ?? {});
      if (this.addFails !== null) {
        return json(this.addFails.status, {
          error: { code: this.addFails.code, message: 'refused' },
        });
      }
      const keys = await OWNER_KEYS;
      const id = String(body?.id);
      this.requestRows.push({
        id,
        machine: String(body?.machine),
        projectId: String(body?.projectId),
        path: await open(keys, bindings.directoryPath(id), String(body?.path)),
        state: 'pending',
        reason: null,
      });
      return json(200, {});
    }
    if (method === 'POST' && path === dismissRequestClientDirectoryRoute.path) {
      if (this.dismissFails)
        return json(500, { error: { code: 'internal', message: 'no answer' } });
      this.requestRows.splice(
        this.requestRows.findIndex((row) => row.id === body?.id),
        1,
      );
      this.dismissed.push(String(body?.id));
      return json(200, {});
    }
    return super.answer(method, path, body);
  }
}

let world: ProjectWorld;
let router: DataRouter;

const render = (path = PAGE) => {
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({ path, check: world.check, clock: frozenClock });
  router = view.router;
  return view;
};

const folder = () => screen.findByRole('textbox', { name: /^Folder/ });
const addButton = () => screen.getByRole('button', { name: 'Add directory' });

beforeEach(() => {
  world = new ProjectWorld({ session: 'not-required' });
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
  ];
});

afterEach(() => {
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
          .map((cell) => cell.textContent),
      );
    expect(rows).toEqual([
      ['laptop', '/work/docs', '—', 'Never'],
      ['mac-mini', '/work/rumo', 'github.com/acme/rumo', '2 h ago'],
    ]);
    expect(within(table).getByRole('img', { name: 'Offline' })).toBeInTheDocument();
    expect(
      world.directoryQueries.every(
        (query) => query.get('project') === PROJECT_WORK && query.get('withLastUsed') === 'true',
      ),
    ).toBe(true);
    expect(screen.getByRole('heading', { level: 1, name: 'Work' })).toBeInTheDocument();
  });

  it('says a project with no directory waits, and offers the form', async () => {
    world.directories = [];
    render();

    expect(
      await screen.findByText('No directory yet. Tasks of Work wait until a machine has one.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(await folder()).toBeInTheDocument();
  });

  it('requests a directory sealed under its own id, clears Folder, focuses it and shows the pending row', async () => {
    world.machines = [world.machines[0]!];
    world.directories = [];
    const { user } = render();

    await user.type(await folder(), '/code/mine');
    expect(screen.getByRole('combobox', { name: 'Machine' })).toHaveValue('mac-mini');
    await user.click(addButton());

    await waitFor(() => expect(world.added).toHaveLength(1));
    const sent = world.added[0] ?? {};
    expect(sent).toMatchObject({ machine: 'mac-mini', projectId: PROJECT_WORK });
    expect(
      await open(await OWNER_KEYS, bindings.directoryPath(String(sent.id)), String(sent.path)),
    ).toBe('/code/mine');
    expect(await screen.findByText('Waiting for mac-mini…')).toBeInTheDocument();
    expect(screen.getByText('/code/mine')).toBeInTheDocument();
    await waitFor(() => expect(folder()).resolves.toHaveValue(''));
    expect(await folder()).toHaveFocus();
  });

  it('says a pending request is waiting on an offline machine', async () => {
    world.requestRows.push({
      id: PENDING,
      machine: 'laptop',
      projectId: PROJECT_WORK,
      path: '/code/new',
      state: 'pending',
      reason: null,
    });
    render();

    expect(await screen.findByText('Waiting for laptop, which is offline.')).toBeInTheDocument();
    expect(world.requestQueries.every((query) => query.get('project') === PROJECT_WORK)).toBe(true);
  });

  it.each([
    ['not-found', 'No such folder on mac-mini.'],
    ['not-a-directory', 'That path on mac-mini is a file, not a folder.'],
    ['already-listed', 'mac-mini already lists that folder.'],
    ['too-many', 'mac-mini lists the most directories it can. Remove one with rumo dirs rm.'],
  ] as const)('words a %s refusal and dismisses it', async (reason, sentence) => {
    world.requestRows.push({
      id: REFUSED,
      machine: 'mac-mini',
      projectId: PROJECT_WORK,
      path: '/typo',
      state: 'refused',
      reason,
    });
    const { user } = render();

    const sentenceOf = (_: string, element: Element | null) =>
      element?.parentElement?.hasAttribute('data-refused') === true &&
      element.textContent === sentence;
    expect(await screen.findByText(sentenceOf)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss /typo' }));

    await waitFor(() => expect(screen.queryByText(sentenceOf)).toBeNull());
    expect(world.dismissed).toEqual([REFUSED]);
  });

  it('says a refused dismiss left the request listed and raises a brief toast', async () => {
    world.requestRows.push({
      id: REFUSED,
      machine: 'mac-mini',
      projectId: PROJECT_WORK,
      path: '/typo',
      state: 'refused',
      reason: 'not-found',
    });
    world.dismissFails = true;
    const { user } = render();

    await user.click(await screen.findByRole('button', { name: 'Dismiss /typo' }));

    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(DISMISS_FAILED);
    expect(toastOf()).toHaveTextContent(DISMISS_FAILED);
    expect(screen.getByRole('button', { name: 'Dismiss /typo' })).toBeInTheDocument();
  });

  it('keeps Add directory disabled and names the field error for a relative path', async () => {
    const { user } = render();
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Machine' }), 'mac-mini');

    await user.type(await folder(), 'work/app');

    expect(await screen.findByText('Use the full path, starting with /.')).toBeInTheDocument();
    expect(addButton()).toBeDisabled();
    await user.clear(await folder());
    await user.type(await folder(), 'C:\\work\\app');
    expect(screen.queryByText('Use the full path, starting with /.')).toBeNull();
    expect(addButton()).toBeEnabled();
  });

  it('makes the owner choose when several machines are connected', async () => {
    const { user } = render();
    await user.type(await folder(), '/work/new');

    expect(screen.getByRole('combobox', { name: 'Machine' })).toHaveValue('');
    expect(addButton()).toBeDisabled();
    expect(screen.getByRole('option', { name: 'laptop (offline)' })).toBeInTheDocument();
  });

  it('replaces the form with a link to Machines when none is connected', async () => {
    world.machines = [];
    world.directories = [];
    render();

    expect(await screen.findByRole('link', { name: 'Connect a machine first.' })).toHaveAttribute(
      'href',
      '/settings/machines',
    );
    expect(screen.queryByRole('button', { name: 'Add directory' })).toBeNull();
  });

  it('shows the directories read-only with the update note on a server without project directories', async () => {
    world.features = ['projects', 'directories', 'machine-presence'];
    render();

    expect(await screen.findByText(/cannot add directories from the board/)).toBeInTheDocument();
    expect(screen.getByText('rumo dirs add').tagName).toBe('CODE');
    expect(await screen.findByText('/work/rumo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add directory' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Last used' })).toBeNull();
    expect(world.requestQueries).toHaveLength(0);
    expect(world.directoryQueries.every((query) => !query.has('withLastUsed'))).toBe(true);
  });

  it.each([
    ['conflict', 409, 'the project is archived or too many requests are waiting'],
    ['not-found', 404, 'That machine or project no longer exists.'],
  ] as const)(
    'shows a %s answer beside the form with a brief toast, and clears the line on edit',
    async (code, status, text) => {
      world.addFails = { status, code };
      const { user } = render();
      await user.selectOptions(
        await screen.findByRole('combobox', { name: 'Machine' }),
        'mac-mini',
      );
      await user.type(await folder(), '/work/new');
      await user.click(addButton());

      await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
      expect(
        within(screen.getByRole('form', { name: 'Add directory' })).getByRole('alert'),
      ).toHaveTextContent(text);
      expect(toastOf()).toHaveTextContent(text);
      expect(await folder()).toHaveValue('/work/new');

      await user.type(await folder(), 'x');

      expect(screen.getAllByRole('alert')).toEqual([toastOf()]);
    },
  );

  it('says the project does not exist for an unknown id', async () => {
    render('/settings/projects/00000000-0000-4000-8000-000000000000');

    expect(await screen.findByText('No project with that id.')).toBeInTheDocument();
  });

  it('opens from the Projects list by its title, and shows the directory count', async () => {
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

  it('links an empty machine to the Projects list', async () => {
    world.directories = [];
    render('/settings/machines/mac-mini');

    expect(
      await screen.findByRole('link', { name: 'Add one from its project in Settings › Projects.' }),
    ).toHaveAttribute('href', '/settings/projects');
  });

  it('shows "‹ Projects" and the project name in the phone header', async () => {
    media.width = 375;
    render();

    const header = await screen.findByRole('banner');
    expect(await within(header).findByRole('link', { name: 'Projects' })).toHaveAttribute(
      'href',
      '/settings/projects',
    );
    expect(within(header).getByText('Work')).toBeInTheDocument();
  });
});
