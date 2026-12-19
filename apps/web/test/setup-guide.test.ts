import {
  createClientProjectRoute,
  createClientTaskRoute,
  dismissRequestClientDirectoryRoute,
  listRequestsClientDirectoriesRoute,
  requestAddClientDirectoryRoute,
  updateClientProjectRoute,
  type DirectoryRefusal,
} from '@rumo/contract';
import { bindings, open, seal } from '@rumo/sealing';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SETUP_POLL_MS } from '../src/routes/setup/SetupGuide.js';
import { SAY_HI_PROMPT } from '../src/setup/index.js';
import { inputBinding } from '../src/tasks/card-model.js';
import { OWNER_KEYS, frozenClock, isoAt, minutes } from './board-world.js';
import { json } from './fake-board.js';
import { toastOf } from './page-helpers.js';
import { PASSPHRASE, REISSUED_TOKEN, TOKEN } from './pages-world.js';
import { PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { DIRECTORY_REPO } from './task-world.js';

interface StoredRequest {
  readonly id: string;
  readonly machine: string;
  readonly projectId: string;
  readonly path: string;
  state: 'pending' | 'refused';
  reason: DirectoryRefusal | null;
}

class GuideWorld extends ProjectsWorld {
  readonly requestRows: StoredRequest[] = [];
  readonly added: Record<string, unknown>[] = [];
  readonly dismissed: string[] = [];
  readonly created: Record<string, unknown>[] = [];
  requestsFail = false;
  createFails = false;

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    const keys = await OWNER_KEYS;
    if (method === 'GET' && path === listRequestsClientDirectoriesRoute.path) {
      if (this.requestsFail) {
        return json(500, { error: { code: 'internal', message: 'no answer' } });
      }
      const project = new URL(this.current.pathWithQuery, 'http://localhost').searchParams.get(
        'project',
      );
      return json(200, {
        requests: await Promise.all(
          this.requestRows
            .filter((row) => project === null || row.projectId === project)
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
      this.dismissed.push(String(body?.id));
      this.requestRows.splice(
        this.requestRows.findIndex((row) => row.id === body?.id),
        1,
      );
      return json(200, {});
    }
    if (method === 'POST' && path === createClientTaskRoute.path) {
      if (this.createFails) {
        return json(500, { error: { code: 'internal', message: 'The task was not created.' } });
      }
      this.created.push(body ?? {});
      await this.seed({
        id: String(body?.id),
        title: 'Say hi',
        status: 'todo',
        overrides: { projectId: String(body?.projectId ?? PROJECT_HOME_ID) },
      });
      return json(200, { task: null });
    }
    return super.answer(method, path, body);
  }

  apply(request: StoredRequest, machine: string): void {
    this.requestRows.splice(this.requestRows.indexOf(request), 1);
    this.directories.push({
      id: DIRECTORY_REPO,
      path: request.path,
      machine,
      projectId: request.projectId,
    });
  }
}

let world: GuideWorld;

const seen = (name = 'laptop') => ({
  name,
  clientStatus: 'current' as const,
  lastSeenAt: isoAt(-minutes(1)),
});

const render = (path = '/') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const poll = async (): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SETUP_POLL_MS);
  });
};

const stepOf = (name: string): HTMLElement => {
  const row = screen.getByRole('heading', { name, level: 3 }).closest('li');
  if (row === null) throw new Error(`no step ${name}`);
  return row;
};

const guide = () => screen.findByRole('heading', { name: 'Set up Rumo' });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  world = new GuideWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'project-directories', 'machine-presence'];
  world.onlineWithinSeconds = 270;
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.seedKeySetup();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('the set-up guide in the board place', () => {
  it('[web-261] shows on a fresh board with the machine step open and no empty board behind it', async () => {
    render();

    await guide();
    expect(stepOf('Account')).toHaveTextContent('Done');
    expect(stepOf('Machine')).toHaveAttribute('aria-current', 'step');
    expect(within(stepOf('Machine')).getByLabelText('Name')).toBeInTheDocument();
    expect(stepOf('Project')).toHaveTextContent('Name a project and add its folder.');
    expect(stepOf('First task')).toHaveTextContent('Run "Say hi" to check it all works.');
    expect(screen.queryByRole('heading', { name: 'No tasks yet' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Set-up is not finished/)).not.toBeInTheDocument();
    const filled = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('data-variant') === 'filled');
    expect(filled.map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(
      ['New task'],
    );
  });

  it('[web-261] adds a machine, shows both ways to use its token and finishes the step when it connects', async () => {
    const { user } = render();
    await guide();
    const machine = within(stepOf('Machine'));
    await user.type(machine.getByLabelText('Name'), 'build-1');
    await user.type(machine.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(machine.getByRole('button', { name: 'Add machine' }));

    expect(await machine.findByText(TOKEN)).toBeInTheDocument();
    expect(machine.getByRole('button', { name: 'Copy token' })).toHaveFocus();
    expect(machine.getByText('On the Mac that runs the server')).toBeInTheDocument();
    expect(machine.getByText('On another computer')).toBeInTheDocument();
    expect(machine.getByText(/rumo init --url/)).toBeInTheDocument();
    expect(machine.getByText('Waiting for build-1 to connect…')).toBeInTheDocument();
    expect(machine.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument();
    expect(world.issued).toEqual(['build-1']);

    world.machines[0] = { ...world.machines[0]!, ...seen('build-1') };
    await poll();

    await waitFor(() => expect(stepOf('Machine')).toHaveTextContent('Done'));
    expect(stepOf('Machine')).not.toHaveTextContent(TOKEN);
    await waitFor(() =>
      expect(within(stepOf('Project')).getByLabelText('Project name')).toHaveFocus(),
    );
    expect(await screen.findByText('Machine is done. Next: Project.')).toBeInTheDocument();
  });

  it('[web-261] issues a new token for a machine that has not connected', async () => {
    world.machines = [{ name: 'build-1', clientStatus: 'unknown' }];
    const { user } = render();
    await guide();
    const machine = within(stepOf('Machine'));

    expect(await machine.findByText('Waiting for build-1')).toBeInTheDocument();
    await user.click(machine.getByRole('button', { name: 'New token' }));
    await user.type(machine.getByLabelText('Passphrase'), PASSPHRASE);
    const reissue = machine.getByRole('button', { name: 'Reissue token' });
    const cancel = machine.getByRole('button', { name: 'Cancel' });
    expect(cancel.parentElement).toBe(reissue.parentElement);
    expect(cancel.nextElementSibling).toBe(reissue);
    await user.click(reissue);

    expect(await machine.findByText(REISSUED_TOKEN)).toBeInTheDocument();
    expect(machine.getByRole('button', { name: 'Copy token' })).toHaveFocus();
    expect(world.issued).toEqual(['build-1']);
  });

  it('[web-261] names the default project instead of creating a second one, then waits for the folder', async () => {
    world.machines = [seen()];
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));
    expect(project.queryByLabelText('Machine')).not.toBeInTheDocument();

    await user.type(project.getByLabelText('Project name'), 'rumo');
    await user.type(project.getByLabelText(/^Folder/), '/work/rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    expect(await project.findByText('Waiting for laptop to add the folder…')).toBeInTheDocument();
    expect(stepOf('Project')).toHaveTextContent('Waiting for the folder');
    expect(world.writes.map((write) => write.path)).toEqual([updateClientProjectRoute.path]);
    expect(world.rows).toMatchObject([{ id: PROJECT_HOME_ID, name: 'rumo' }]);
    expect(world.added).toMatchObject([{ machine: 'laptop', projectId: PROJECT_HOME_ID }]);

    const [request] = world.requestRows;
    world.apply(request!, 'laptop');
    await poll();

    await waitFor(() => expect(stepOf('Project')).toHaveTextContent('rumo · /work/rumo on laptop'));
    expect(within(stepOf('Project')).getByText('rumo · /work/rumo on laptop')).toHaveAttribute(
      'title',
      'rumo · /work/rumo on laptop',
    );
    expect(within(stepOf('First task')).getByLabelText('Prompt')).toHaveValue(SAY_HI_PROMPT);
  });

  it('[web-261] stays on screen when the folder requests cannot be read', async () => {
    world.machines = [seen()];
    world.requestsFail = true;
    render();
    await guide();

    expect(await within(stepOf('Project')).findByLabelText('Project name')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.getByRole('heading', { name: 'Set up Rumo' })).toBeInTheDocument();
  });

  it('[web-261] creates a new project when the default one already has a name', async () => {
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: 'Home', icon: null, isDefault: true }]);
    world.machines = [seen('laptop'), seen('mac-mini')];
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    await user.type(project.getByLabelText('Project name'), 'rumo');
    await user.selectOptions(project.getByLabelText('Machine'), 'mac-mini');
    await user.type(project.getByLabelText(/^Folder/), '/work/rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    await project.findByText('Waiting for mac-mini to add the folder…');
    expect(world.writes.map((write) => write.path)).toEqual([createClientProjectRoute.path]);
    expect(world.rows.map((row) => row.name)).toEqual(['Home', 'rumo']);
    expect(world.added).toMatchObject([{ machine: 'mac-mini', projectId: world.rows[1]!.id }]);
  });

  it('[web-261] shows the refusal under the fields and retries on the same project', async () => {
    world.machines = [seen()];
    world.requestRows.push({
      id: '99999999-9999-4999-8999-999999999992',
      machine: 'laptop',
      projectId: PROJECT_HOME_ID,
      path: '/work/rumoo',
      state: 'refused',
      reason: 'not-found',
    });
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    expect(await project.findByText('No such folder on laptop.')).toBeInTheDocument();
    expect(stepOf('Project')).toHaveTextContent('Refused');
    expect(project.getByLabelText(/^Folder/)).toHaveValue('/work/rumoo');
    expect(project.getByLabelText('Project name')).toHaveValue('');
    await user.type(project.getByLabelText('Project name'), 'rumo');
    await user.clear(project.getByLabelText(/^Folder/));
    await user.type(project.getByLabelText(/^Folder/), '/work/rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    await project.findByText('Waiting for laptop to add the folder…');
    expect(world.dismissed).toEqual(['99999999-9999-4999-8999-999999999992']);
    expect(world.added).toHaveLength(1);
  });

  it('[web-261] starts a refused retry with the named project and its folder, and keeps the same project', async () => {
    world.machines = [seen()];
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: 'rumo', icon: null, isDefault: true }]);
    world.requestRows.push({
      id: '99999999-9999-4999-8999-999999999992',
      machine: 'laptop',
      projectId: PROJECT_HOME_ID,
      path: '/work/rumoo',
      state: 'refused',
      reason: 'not-found',
    });
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    expect(await project.findByText('No such folder on laptop.')).toBeInTheDocument();
    expect(project.getByLabelText('Project name')).toHaveValue('rumo');
    expect(project.getByLabelText(/^Folder/)).toHaveValue('/work/rumoo');
    await user.clear(project.getByLabelText(/^Folder/));
    await user.type(project.getByLabelText(/^Folder/), '/work/rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    await project.findByText('Waiting for laptop to add the folder…');
    expect(world.rows).toHaveLength(1);
    expect(world.added).toMatchObject([{ machine: 'laptop', projectId: PROJECT_HOME_ID }]);
  });

  it('[web-230] a refused first task shows its reason under the prompt and in the toast', async () => {
    world.machines = [seen()];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: 'rumo', icon: null, isDefault: true }]);
    world.createFails = true;
    const { user } = render();
    await guide();
    const task = within(stepOf('First task'));

    await user.click(task.getByRole('button', { name: 'Create task' }));

    expect(await task.findByText('The task was not created.')).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent('The task was not created.');
  });

  it('[web-261] creates one say-hi task in the set-up project, follows it, and stays mounted until it finishes', async () => {
    world.machines = [seen()];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: 'rumo', icon: null, isDefault: true }]);
    const { user } = render();
    await guide();
    const task = within(stepOf('First task'));

    expect(task.getByText('Runs in rumo on any machine')).toBeInTheDocument();
    await user.click(task.getByRole('button', { name: 'Create task' }));

    expect(await task.findByRole('link', { name: 'Say hi' })).toBeInTheDocument();
    expect(task.getByRole('button', { name: 'Open task' })).toHaveFocus();
    expect(task.getByText('Todo')).toBeInTheDocument();
    expect(world.created).toHaveLength(1);
    const [sent] = world.created;
    expect(sent).not.toHaveProperty('place');
    expect(sent).not.toHaveProperty('projectId');
    const keys = await OWNER_KEYS;
    const binding = inputBinding({ task: String(sent?.id) }, 'user', {
      forkOf: null,
      agent: null,
      directoryId: null,
    });
    expect(await open(keys, binding, String(sent?.input))).toBe(SAY_HI_PROMPT);
    expect(screen.getByRole('heading', { name: 'Set up Rumo' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Todo' })).not.toBeInTheDocument();

    world.tasks[0]!.status = 'running';
    await act(async () => world.push('changed'));
    expect(
      await task.findByText('Running', { selector: '.mantine-Badge-label' }),
    ).toBeInTheDocument();
    expect(stepOf('First task')).toHaveTextContent('Running');

    world.tasks[0]!.status = 'needs-me';
    await act(async () => world.push('changed'));

    expect(await screen.findByRole('heading', { name: 'Rumo is ready' })).toBeInTheDocument();
    expect(screen.getByText(/The first task ran on laptop in rumo\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open the task' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip set-up' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go to board' }));
    expect(await screen.findByRole('link', { name: 'Say hi' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Rumo is ready' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Set-up is not finished/)).not.toBeInTheDocument();
  });
});

describe('leaving and resuming the set-up guide', () => {
  it('[web-263] skip puts the board and its pointer back for the session and a new session shows the guide again', async () => {
    const first = render();
    await guide();
    await first.user.click(screen.getByRole('button', { name: 'Skip set-up' }));

    expect(await screen.findByText(/Set-up is not finished/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Set up Rumo' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No tasks yet' })).toBeInTheDocument();

    first.unmount();
    sessionStorage.clear();
    render();
    await guide();
  });

  it('[web-264] resumes at the first step not done, on the guide page at any time', async () => {
    world.machines = [seen()];
    await world.seed({ id: 't1', title: 'Open one', status: 'todo' });
    render('/setup');

    await guide();
    expect(stepOf('Machine')).toHaveTextContent('Done');
    expect(stepOf('Project')).toHaveAttribute('aria-current', 'step');
    expect(within(stepOf('Project')).getByLabelText('Project name')).toBeInTheDocument();
  });

  it('[web-264] shows the board and the pointer when it loads with an open task', async () => {
    world.machines = [seen()];
    await world.seed({ id: 't1', title: 'Open one', status: 'todo' });
    render();

    expect(await screen.findByRole('link', { name: 'Open one' })).toBeInTheDocument();
    expect(await screen.findByText(/no project has a folder yet/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Set up Rumo' })).not.toBeInTheDocument();
  });

  it('[web-265] never takes the board once a task has reached Needs me', async () => {
    await world.seed({ id: 't1', title: 'Waits on me', status: 'needs-me' });
    render();

    expect(await screen.findByRole('link', { name: 'Waits on me' })).toBeInTheDocument();
    expect(await screen.findByText(/no machine has connected yet/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Set up Rumo' })).not.toBeInTheDocument();
  });

  it('[web-264] shows the finished state on the guide page once every step is done', async () => {
    world.machines = [seen()];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    await world.seed({ id: 't1', title: 'Say hi', status: 'done' });
    const { user, router } = render('/setup');

    expect(await screen.findByRole('heading', { name: 'Rumo is ready' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go to board' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});
