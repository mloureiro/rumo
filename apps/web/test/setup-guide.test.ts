import {
  createClientProjectRoute,
  createClientTaskRoute,
  listClientDirectoriesRoute,
  listClientTasksRoute,
  updateClientProjectRoute,
} from '@rumo/contract';
import { open } from '@rumo/sealing';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SETUP_POLL_MS } from '../src/routes/setup/SetupGuide.js';
import { SAY_HI_PROMPT } from '../src/setup/index.js';
import { inputBinding } from '../src/tasks/card-model.js';
import { OWNER_KEYS, frozenClock, isoAt, minutes } from './board-world.js';
import { MACHINE_NOT_IN_APP, REISSUE_NOT_IN_APP } from '../src/machines/index.js';
import { fated, json, nativeBridge } from './fake-board.js';
import { toastOf } from './page-helpers.js';
import { PASSPHRASE, REISSUED_TOKEN, TOKEN } from './pages-world.js';
import { PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { DIRECTORY_REPO } from './task-world.js';

const OTHER_FOLDER = '33333333-3333-4333-8333-333333333334';
const OLD_PROJECT_ID = '77777777-7777-4777-8777-777777777773';

class GuideWorld extends ProjectsWorld {
  readonly created: Record<string, unknown>[] = [];
  createFails = false;
  machineListFails = false;
  holdCreate: Promise<void> | null = null;

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (
      method === 'GET' &&
      path === listClientDirectoriesRoute.path &&
      this.machineListFails &&
      new URL(this.current.pathWithQuery, 'http://localhost').searchParams.has('machine')
    ) {
      return json(500, { error: { code: 'internal', message: 'no answer' } });
    }
    if (method === 'POST' && path === createClientTaskRoute.path) {
      if (this.createFails) {
        return json(500, { error: { code: 'internal', message: 'internal error' } });
      }
      this.created.push(body ?? {});
      if (this.answerFates.has(path))
        return fated(this.answerFates, path, json(200, { task: null }));
      await this.seed({
        id: String(body?.id),
        title: 'Say hi',
        status: 'todo',
        overrides: { projectId: String(body?.projectId ?? PROJECT_HOME_ID) },
      });
      await this.holdCreate;
      return json(200, { task: null });
    }
    return super.answer(method, path, body);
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

const renderInWrapper = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({
    path: '/',
    check: world.check,
    clock: frozenClock,
    context: { pageOrigin: 'http://localhost', bridge: nativeBridge(world) },
  });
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

const seedWithArchivedFolder = async (defaultName: string | null = null): Promise<void> => {
  world.machines = [seen()];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: defaultName, icon: null, isDefault: true },
    { id: OLD_PROJECT_ID, name: 'Old', icon: null, isDefault: false },
  ]);
  world.rows[1]!.archived = true;
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop', projectId: OLD_PROJECT_ID },
  ];
};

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
    expect(stepOf('Project')).toHaveTextContent(
      'Declare a folder on the machine, then name its project.',
    );
    expect(stepOf('First task')).toHaveTextContent('Run "Say hi" to check it all works.');
    const waiting = within(stepOf('First task')).getByRole('button', { name: 'Create task' });
    expect(waiting).toBeDisabled();
    expect(waiting).toHaveAccessibleDescription('Add a project with a folder first.');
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
      expect(within(stepOf('Project')).getByRole('button', { name: 'Copy command' })).toHaveFocus(),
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

  it('[web-390] inside a wrapper the machine step says where to add one and shows no form', async () => {
    renderInWrapper();
    await guide();
    const machine = within(stepOf('Machine'));

    expect(await machine.findByText(MACHINE_NOT_IN_APP)).toBeInTheDocument();
    expect(machine.getByText('A machine runs the tasks with Claude Code.')).toBeInTheDocument();
    expect(machine.queryByLabelText('Name')).not.toBeInTheDocument();
    expect(machine.queryByLabelText('Passphrase')).not.toBeInTheDocument();
    expect(machine.queryByRole('button')).not.toBeInTheDocument();
    expect(machine.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('[web-390] inside a wrapper a machine not connected says where to reissue, keeps the wait hint and offers no New token', async () => {
    world.machines = [{ name: 'build-1', clientStatus: 'unknown' }];
    renderInWrapper();
    await guide();
    const machine = within(stepOf('Machine'));

    expect(await machine.findByText(REISSUE_NOT_IN_APP)).toBeInTheDocument();
    expect(machine.getByText('build-1 is added')).toBeInTheDocument();
    expect(machine.getByText('Waiting for build-1 to connect…')).toBeInTheDocument();
    expect(machine.queryByRole('button', { name: 'New token' })).not.toBeInTheDocument();
    expect(machine.queryByLabelText('Passphrase')).not.toBeInTheDocument();
  });

  it('[web-261] with no folder declared the project step shows both ways to declare one, the command to copy and a wait hint, and asks for no input', async () => {
    world.machines = [seen()];
    render();
    await guide();
    const project = within(stepOf('Project'));

    expect(await project.findByText('Waiting for a folder from laptop…')).toBeInTheDocument();
    expect(
      project.getByText(/menu-bar menu › Folders…, Add folder…, pick the folder/),
    ).toBeVisible();
    expect(project.getByText('rumo dirs add')).toBeInTheDocument();
    expect(project.getByRole('button', { name: 'Copy command' })).toBeInTheDocument();
    expect(stepOf('Project')).toHaveTextContent('Waiting for a folder');
    expect(project.queryByRole('textbox')).not.toBeInTheDocument();
    expect(project.queryByRole('combobox')).not.toBeInTheDocument();
    expect(project.queryByRole('button', { name: 'Add project' })).not.toBeInTheDocument();
  });

  it('[web-261] a folder declared on the machine shows up picked in the Folder select without a reload', async () => {
    world.machines = [seen()];
    render();
    await guide();
    const project = within(stepOf('Project'));
    await project.findByText('Waiting for a folder from laptop…');

    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    await poll();

    const folder = await project.findByLabelText('Folder');
    expect(folder).toHaveDisplayValue('/work/rumo on laptop');
    expect(stepOf('Project')).toHaveTextContent('Next');
    expect(project.getByRole('button', { name: 'Add project' })).toBeDisabled();
    expect(project.getByRole('button', { name: 'Add project' })).toHaveAccessibleDescription(
      'Name the project and choose a folder.',
    );
  });

  it('[web-261] groups the folders by machine when two machines declared one and waits for a pick', async () => {
    world.machines = [seen('laptop'), seen('mac-mini')];
    world.directories = [
      { id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' },
      { id: OTHER_FOLDER, path: '/work/other', machine: 'mac-mini' },
    ];
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    const folder = await project.findByLabelText('Folder');
    expect(folder).toHaveDisplayValue('Choose a folder');
    expect(folder).not.toHaveAttribute('data-picked');
    expect(within(folder).getByRole('group', { name: 'laptop' })).toBeInTheDocument();
    expect(within(folder).getByRole('group', { name: 'mac-mini' })).toBeInTheDocument();
    await user.type(project.getByLabelText('Project name'), 'rumo');
    expect(project.getByRole('button', { name: 'Add project' })).toBeDisabled();
    await user.selectOptions(folder, OTHER_FOLDER);
    expect(project.getByRole('button', { name: 'Add project' })).toBeEnabled();
    expect(folder).toHaveAttribute('data-picked');
  });

  it('[web-261] names the unnamed default project that already holds the folder and moves nothing', async () => {
    world.machines = [seen()];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    await user.type(await project.findByLabelText('Project name'), 'rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    await waitFor(() => expect(stepOf('Project')).toHaveTextContent('rumo · /work/rumo on laptop'));
    expect(world.writes.map((write) => write.path)).toEqual([updateClientProjectRoute.path]);
    expect(world.rows).toMatchObject([{ id: PROJECT_HOME_ID, name: 'rumo' }]);
    expect(world.directoryMoves).toEqual([]);
    expect(within(stepOf('Project')).getByText('rumo · /work/rumo on laptop')).toHaveAttribute(
      'title',
      'rumo · /work/rumo on laptop',
    );
    await waitFor(() =>
      expect(within(stepOf('First task')).getByLabelText('Prompt')).toHaveValue(SAY_HI_PROMPT),
    );
  });

  it('[web-261] names the default project and moves a folder that sits in another project into it', async () => {
    await seedWithArchivedFolder();
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    await user.type(await project.findByLabelText('Project name'), 'rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    await waitFor(() =>
      expect(world.directoryMoves).toEqual([{ id: DIRECTORY_REPO, projectId: PROJECT_HOME_ID }]),
    );
    expect(world.writes.map((write) => write.path)).toEqual([updateClientProjectRoute.path]);
    await waitFor(() => expect(stepOf('Project')).toHaveTextContent('Done'));
  });

  it('[web-261] creates a new project and moves the folder in when the default project already has a name', async () => {
    await seedWithArchivedFolder('Home');
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    await user.type(await project.findByLabelText('Project name'), 'rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    await waitFor(() => expect(world.directoryMoves).toHaveLength(1));
    expect(world.writes.map((write) => write.path)).toEqual([createClientProjectRoute.path]);
    const created = world.rows.at(-1)!;
    expect(created.name).toBe('rumo');
    expect(world.directoryMoves).toEqual([{ id: DIRECTORY_REPO, projectId: created.id }]);
  });

  it('[web-261] a folder in use opens the shared confirmation and moves with its tasks once confirmed', async () => {
    await seedWithArchivedFolder();
    world.directoryUse.set(DIRECTORY_REPO, 'tasks');
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    await user.type(await project.findByLabelText('Project name'), 'rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Move /work/rumo to rumo?')).toBeInTheDocument();
    expect(world.directoryMoves).toHaveLength(1);
    await user.click(dialog.getByRole('button', { name: 'Move with them' }));

    await waitFor(() => expect(world.directoryMoves).toHaveLength(2));
    expect(world.directoryMoves[1]).toEqual({
      id: DIRECTORY_REPO,
      projectId: PROJECT_HOME_ID,
      withUsers: true,
    });
    await waitFor(() => expect(stepOf('Project')).toHaveTextContent('Done'));
  });

  it('[web-261] a folder with a running task says when it can move and leaves the form in place', async () => {
    await seedWithArchivedFolder();
    world.directoryUse.set(DIRECTORY_REPO, 'running');
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    await user.type(await project.findByLabelText('Project name'), 'rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    expect(
      await project.findByText('A task in this folder is running. Move it when the task ends.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(project.getByRole('button', { name: 'Add project' })).toBeEnabled();
  });

  it('[web-261] [web-392] a folder the server cannot add says why in the form and in a toast', async () => {
    await seedWithArchivedFolder();
    world.failing.add('directory-move');
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    await user.type(await project.findByLabelText('Project name'), 'rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));

    const sentence = 'The folder could not be added. The server could not finish the request.';
    expect(await project.findByText(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-261] says the folders could not be loaded, offers Try again and keeps Add project off', async () => {
    world.machines = [seen()];
    world.machineListFails = true;
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));

    expect(await project.findByText('The folders could not be loaded.')).toBeInTheDocument();
    await user.type(project.getByLabelText('Project name'), 'rumo');
    expect(project.getByRole('button', { name: 'Add project' })).toBeDisabled();

    world.machineListFails = false;
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    await user.click(project.getByRole('button', { name: 'Try again' }));
    expect(await project.findByLabelText('Project name')).toHaveValue('rumo');

    await waitFor(() =>
      expect(project.getByLabelText('Folder')).toHaveDisplayValue('/work/rumo on laptop'),
    );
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

    const sentence =
      'The server could not finish the request. The task may have been created. Trying again will not make a second one.';
    expect(await task.findByText(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-648] after a lost answer the first task is sent again with the same id and the form closes', async () => {
    world.machines = [seen()];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: 'rumo', icon: null, isDefault: true }]);
    world.answerFates.set(createClientTaskRoute.path, 'answer-lost');
    const { user } = render();
    await guide();
    const task = within(stepOf('First task'));
    await user.click(task.getByRole('button', { name: 'Create task' }));
    await task.findByText(/The task may have been created/);

    await user.click(task.getByRole('button', { name: 'Create task' }));

    expect(await task.findByRole('button', { name: 'Open task' })).toBeInTheDocument();
    expect(world.created).toHaveLength(2);
    expect(world.created[1]?.id).toBe(world.created[0]?.id);
  });

  it('[web-648] after a lost answer the project is sent again with the same id and its folder moves in', async () => {
    await seedWithArchivedFolder('Home');
    world.answerFates.set(createClientProjectRoute.path, 'answer-lost');
    const { user } = render();
    await guide();
    const project = within(stepOf('Project'));
    await user.type(await project.findByLabelText('Project name'), 'rumo');
    await user.click(project.getByRole('button', { name: 'Add project' }));
    await project.findByText(
      'The connection to the server was lost. The project may have been created. Trying again will not make a second one.',
    );

    await user.click(project.getByRole('button', { name: 'Add project' }));

    await waitFor(() => expect(stepOf('Project')).toHaveTextContent('Done'));
    const creates = world.writes.filter((write) => write.path === createClientProjectRoute.path);
    expect(creates).toHaveLength(2);
    expect(creates[1]?.body.id).toBe(creates[0]?.body.id);
    expect(world.directoryMoves).toEqual([{ id: DIRECTORY_REPO, projectId: creates[0]?.body.id }]);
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

  it('[web-261] focuses Open task as soon as the pushed list shows the new task, before the create answers', async () => {
    world.machines = [seen()];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/rumo', machine: 'laptop' }];
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: 'rumo', icon: null, isDefault: true }]);
    let release: () => void = () => undefined;
    world.holdCreate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = render();
    await guide();
    const task = within(stepOf('First task'));

    await user.click(task.getByRole('button', { name: 'Create task' }));
    await vi.waitFor(() => expect(world.tasks).toHaveLength(1));
    await act(async () => world.push('changed'));

    expect(await task.findByRole('link', { name: 'Say hi' })).toBeInTheDocument();
    expect(task.getByRole('button', { name: 'Open task' })).toHaveFocus();

    await act(async () => release());

    expect(task.getByRole('button', { name: 'Open task' })).toHaveFocus();
    expect(world.created).toHaveLength(1);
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
    expect(
      await within(stepOf('Project')).findByText('Waiting for a folder from laptop…'),
    ).toBeInTheDocument();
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

describe('the board while the guide waits for the task list to refresh', () => {
  it('[web-375] never shows the empty board before the guide when the list refreshes as the last set-up fact arrives', async () => {
    let releaseClosed: () => void = () => undefined;
    let releaseList: () => void = () => undefined;
    const closedGate = new Promise<void>((resolve) => {
      releaseClosed = resolve;
    });
    const listGate = new Promise<void>((resolve) => {
      releaseList = resolve;
    });
    let closedAsked = false;
    let holdingList = false;

    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(String(input), 'http://localhost');
      if ((init?.method ?? 'GET') === 'GET' && url.pathname === listClientTasksRoute.path) {
        if (url.searchParams.has('closed')) {
          closedAsked = true;
          await closedGate;
        } else if (holdingList) {
          await listGate;
        }
      }
      return world.fetch(input, init);
    });
    renderApp({ path: '/', check: world.check, clock: frozenClock });
    await vi.waitFor(() => expect(closedAsked).toBe(true));

    let emptyBoardShown = false;
    const watch = new MutationObserver(() => {
      if (document.body.textContent?.includes('No tasks yet') === true) emptyBoardShown = true;
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });

    holdingList = true;
    await act(async () => world.push('changed'));
    await act(async () => releaseClosed());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await act(async () => releaseList());
    await guide();
    watch.disconnect();

    expect(emptyBoardShown).toBe(false);
  });
});
