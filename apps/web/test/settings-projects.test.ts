import {
  archiveClientProjectRoute,
  createClientProjectRoute,
  deleteClientProjectRoute,
  listClientProjectsRoute,
  listClientTasksRoute,
  unarchiveClientProjectRoute,
  updateClientProjectRoute,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CREATE_TIMEOUT_MS } from '../src/auth/api.js';
import { advance } from './silent-server.js';

import { createBrowserRegistry, type ConnectionCheck } from '../src/servers/index.js';
import type { KeyInspector } from '../src/keys/inspect.js';
import { OWNER_KEYS, frozenClock } from './board-world.js';
import { inPlace, rowOf, toastOf } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { PAGE_ORIGIN, alreadyUnlocked, renderApp } from './render.js';
import { media } from './setup.js';
import { DIRECTORY_REPO } from './task-world.js';

const TASK_HOME = '88888888-8888-4888-8888-888888888881';
const TASK_ALPHA = '88888888-8888-4888-8888-888888888882';
const TASK_CLOSED = '88888888-8888-4888-8888-888888888883';
const EPIC = '55555555-5555-4555-8555-555555555551';
const PROJECT_OLD = '77777777-7777-4777-8777-777777777774';
const B_ORIGIN = 'https://b.example';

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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const render = (path = '/settings/projects') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const intercept = (match: (url: URL) => Response | Promise<Response> | null): void => {
  const answer = world.fetch.getMockImplementation();
  world.fetch.mockImplementation(async (input, init) => {
    const refused = await match(new URL(String(input), PAGE_ORIGIN));
    return refused ?? answer?.(input, init) ?? new Response(null, { status: 500 });
  });
};

const failing = (): Response =>
  new Response(JSON.stringify({ error: { code: 'internal', message: 'boom' } }), {
    status: 500,
    headers: { 'content-type': 'application/json' },
  });

const writesTo = (path: string) => world.writes.filter((write) => write.path === path);

const alpha = () => rowOf('Alpha');

describe('Settings › Projects', () => {
  it('[web-083] lists the live projects with their open task counts and the archived ones apart', async () => {
    world.rows.push({
      id: PROJECT_OLD,
      name: 'Old API',
      icon: '📦',
      isDefault: false,
      archived: true,
    });
    render();

    const list = await screen.findByRole('list', { name: /^Projects of / });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(await alpha()).getByText('1 open task')).toBeInTheDocument();
    expect(within(await rowOf('Bravo')).queryByText(/open task/)).not.toBeInTheDocument();
    const archived = await screen.findByRole('list', { name: /^Archived projects of / });
    expect(within(archived).getByText('Old API')).toBeInTheDocument();
    expect(within(archived).getByText(/^Archived \d{1,2} \w+ 2026$/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Archived' })).toBeInTheDocument();
  });

  it('[web-083] a project is created from the page with its name and icon sealed', async () => {
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    await user.type(within(dialog).getByLabelText('Name'), 'Charlie');
    await user.click(within(dialog).getByRole('button', { name: 'Add a project icon' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Other emoji' }), '🌱{Enter}');
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(writesTo(createClientProjectRoute.path)).toHaveLength(1));
    const sent = writesTo(createClientProjectRoute.path)[0]?.body ?? {};
    const keys = await OWNER_KEYS;
    expect(String(sent.name)).not.toContain('Charlie');
    expect(await open(keys, bindings.projectName(String(sent.id)), String(sent.name))).toBe(
      'Charlie',
    );
    expect(await open(keys, bindings.projectIcon(String(sent.id)), String(sent.icon))).toBe('🌱');
    expect(await rowOf('Charlie')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('[web-230] a refused create keeps the dialog open with the message under Name and in a toast', async () => {
    intercept((url) => (url.pathname === createClientProjectRoute.path ? failing() : null));
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    await user.type(within(dialog).getByLabelText('Name'), 'Charlie');
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

    const sentence =
      'The server could not finish the request. The project may have been created. Trying again will not make a second one.';
    expect(await within(dialog).findByText(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
    expect(screen.getByRole('dialog', { name: 'New project' })).toBeInTheDocument();
  });

  it.each([
    ['answer-lost', 'The connection to the server was lost.'],
    ['never-answers', 'The server took too long to answer.'],
  ] as const)(
    '[web-674] a project create with %s is sent again with the same id and the form closes',
    async (fate, reason) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      world.answerFates.set(createClientProjectRoute.path, fate);
      const { user } = render();
      await user.click(await screen.findByRole('button', { name: 'New project' }));
      const dialog = await screen.findByRole('dialog', { name: 'New project' });
      await user.type(within(dialog).getByLabelText('Name'), 'Charlie');
      await user.click(within(dialog).getByRole('button', { name: 'Create project' }));
      await waitFor(() => expect(writesTo(createClientProjectRoute.path)).toHaveLength(1));
      if (fate === 'never-answers') await advance(CREATE_TIMEOUT_MS);
      expect(
        await within(dialog).findByText(
          `${reason} The project may have been created. Trying again will not make a second one.`,
        ),
      ).toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const [first, second] = writesTo(createClientProjectRoute.path);
      expect(second?.body.id).toBe(first?.body.id);
    },
  );

  it('[web-269] New project picks its icon with the picker beside Name and seals a Phosphor icon', async () => {
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    expect(within(dialog).queryByRole('textbox', { name: 'Icon' })).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Name'), 'Delta');
    await user.click(within(dialog).getByRole('button', { name: 'Add a project icon' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Icons' }));
    await user.click(within(dialog).getByRole('button', { name: 'Rocket launch' }));
    expect(
      within(dialog).getByRole('button', { name: 'Project icon: Rocket launch. Change icon' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(writesTo(createClientProjectRoute.path)).toHaveLength(1));
    const sent = writesTo(createClientProjectRoute.path)[0]?.body ?? {};
    expect(
      await open(await OWNER_KEYS, bindings.projectIcon(String(sent.id)), String(sent.icon)),
    ).toBe('ph:rocket-launch');
    const row = await rowOf('Delta');
    expect(
      within(row).getByRole('button', { name: 'Change icon for Delta' }).querySelector('svg'),
    ).not.toBeNull();
  });

  it('[web-269] Escape in the open icon picker closes only the picker and keeps the dialog and its name', async () => {
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    await user.type(within(dialog).getByLabelText('Name'), 'Kept');
    await user.click(within(dialog).getByRole('button', { name: 'Add a project icon' }));
    const search = await within(dialog).findByRole('textbox', { name: 'Search icons' });
    await user.click(search);
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(within(dialog).queryByRole('textbox', { name: 'Search icons' })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'New project' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Kept');
  });

  it('[web-083] a project is renamed in place with the new name sealed and a Saved mark', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Rename Bravo' }),
    );
    const field = screen.getByRole('textbox', { name: 'Name' });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Bravo');
    await user.clear(field);
    await user.type(field, 'Delta{Enter}');

    await waitFor(() => expect(writesTo(updateClientProjectRoute.path)).toHaveLength(1));
    const sent = writesTo(updateClientProjectRoute.path)[0]?.body ?? {};
    expect(sent.id).toBe(PROJECT_BRAVO);
    expect(
      await open(await OWNER_KEYS, bindings.projectName(PROJECT_BRAVO), String(sent.name)),
    ).toBe('Delta');
    const row = await rowOf('Delta');
    expect(within(row).getByText('Saved')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
  });

  it('[web-083] Save name waits for a name and Escape leaves the name unchanged', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Rename Bravo' }),
    );
    const field = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(field);
    expect(screen.getByRole('button', { name: 'Save name' })).toBeDisabled();
    await user.type(field, 'Delta');
    expect(screen.getByRole('button', { name: 'Save name' })).toBeEnabled();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
    expect(await rowOf('Bravo')).toBeInTheDocument();
    expect(writesTo(updateClientProjectRoute.path)).toHaveLength(0);
  });

  it('[web-083] a refused rename keeps the field open and says it was not saved', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Rename Bravo' }),
    );
    world.rows = world.rows.filter((row) => row.id !== PROJECT_BRAVO);
    await user.type(screen.getByRole('textbox', { name: 'Name' }), '2');
    await user.click(screen.getByRole('button', { name: 'Save name' }));

    expect(await inPlace('Not saved. Try again.')).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent('Not saved. Try again.');
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Bravo2');
    expect(screen.getByRole('button', { name: 'Save name' })).toBeEnabled();
  });

  it('[web-083] the icon applies on pick, sealed, and No icon removes it', async () => {
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'Add an icon to Bravo' }));
    await user.click(await screen.findByRole('button', { name: 'Fire 🔥' }));

    await waitFor(() => expect(writesTo(updateClientProjectRoute.path)).toHaveLength(1));
    const sent = writesTo(updateClientProjectRoute.path)[0]?.body ?? {};
    expect(sent.id).toBe(PROJECT_BRAVO);
    expect(
      await open(await OWNER_KEYS, bindings.projectIcon(PROJECT_BRAVO), String(sent.icon)),
    ).toBe('🔥');
    expect(await screen.findByText('Saved')).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Change icon for Bravo' }));
    await user.click(await screen.findByRole('button', { name: 'No icon' }));
    await waitFor(() => expect(writesTo(updateClientProjectRoute.path)).toHaveLength(2));
    expect(writesTo(updateClientProjectRoute.path)[1]?.body).toEqual({
      id: PROJECT_BRAVO,
      icon: null,
    });
    expect(await screen.findByRole('button', { name: 'Add an icon to Bravo' })).toBeInTheDocument();
  });

  it('[web-083] an archived project moves to Archived with no confirmation and can be restored', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Archive Bravo' }),
    );

    await waitFor(() => expect(writesTo(archiveClientProjectRoute.path)).toHaveLength(1));
    const archived = await screen.findByRole('list', { name: /^Archived projects of / });
    expect(within(archived).getByText('Bravo')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(archived).getByRole('button', { name: 'Rename Bravo' })).toBeEnabled();

    await user.click(within(archived).getByRole('button', { name: 'Unarchive Bravo' }));
    await waitFor(() => expect(writesTo(unarchiveClientProjectRoute.path)).toHaveLength(1));
    await waitFor(() =>
      expect(
        screen.queryByRole('list', { name: /^Archived projects of / }),
      ).not.toBeInTheDocument(),
    );
    expect(
      within(await rowOf('Bravo')).getByRole('button', { name: 'Archive Bravo' }),
    ).toBeEnabled();
  });

  it('[web-083] a refused archive says it was not saved beside the row', async () => {
    const { user } = render();
    const row = await rowOf('Bravo');
    world.rows = world.rows.filter((candidate) => candidate.id !== PROJECT_BRAVO);
    await user.click(within(row).getByRole('button', { name: 'Archive Bravo' }));
    expect(await inPlace('Not saved. Try again.')).toBeInTheDocument();
    expect(
      within(await rowOf('Bravo')).getByRole('button', { name: 'Archive Bravo' }),
    ).toBeEnabled();
  });
});

describe('Settings › Projects default project', () => {
  it('[web-083] the default project offers Rename only and shows a Default badge with and without a name', async () => {
    const { user } = render();
    const title = await screen.findByRole('link', { name: 'Default' });
    const row = title.closest('li') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Rename Default' })).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /^Archive / })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /^Delete / })).not.toBeInTheDocument();
    expect(
      within(row).getByText('Default', { selector: '.rumo-settings-tag' }),
    ).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'Rename Default' }));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('');
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Inbox{Enter}');
    const renamed = await rowOf('Inbox');
    expect(within(renamed).getByText('Default')).toBeInTheDocument();
    expect(within(renamed).queryByRole('button', { name: /^Archive / })).not.toBeInTheDocument();
  });
});

describe('Settings › Projects delete', () => {
  it('[web-083] an empty project is deleted after a confirmation with no choice', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Delete Bravo' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    expect(
      within(dialog).getByText(
        'Bravo has no tasks, schedules or directories. This cannot be undone.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(1));
    expect(writesTo(deleteClientProjectRoute.path)[0]?.body).toEqual({ id: PROJECT_BRAVO });
    await waitFor(() => expect(screen.queryByText('Bravo')).not.toBeInTheDocument());
  });

  it('[web-083] a project with tasks asks and moves them to the default project', async () => {
    const { user } = render();
    await user.click(await within(await alpha()).findByRole('button', { name: 'Delete Alpha' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Alpha?' });
    expect(
      within(dialog).getByRole('radio', {
        name: 'Move its tasks, schedules and directories to Default',
      }),
    ).toBeChecked();
    expect(within(dialog).getByRole('radio', { name: /^Delete its tasks/ })).not.toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(1));
    expect(writesTo(deleteClientProjectRoute.path)[0]?.body).toEqual({
      id: PROJECT_ALPHA,
      then: 'move-to-default',
    });
    await waitFor(() =>
      expect(world.tasks.find((task) => task.id === TASK_ALPHA)?.projectId).toBe(PROJECT_HOME_ID),
    );
  });

  it('[web-083] a project with tasks can be deleted together with them', async () => {
    const { user } = render();
    await user.click(await within(await alpha()).findByRole('button', { name: 'Delete Alpha' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Alpha?' });
    await user.click(within(dialog).getByRole('radio', { name: /^Delete its tasks/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(1));
    expect(writesTo(deleteClientProjectRoute.path)[0]?.body).toEqual({
      id: PROJECT_ALPHA,
      then: 'delete',
    });
    await waitFor(() => expect(world.tasks.map((task) => task.id)).not.toContain(TASK_ALPHA));
  });

  it('[web-083] says what the project holds and that its epic goes either way', async () => {
    world.features = [...world.features, 'epics'];
    world.epicRows = [
      { id: EPIC, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
    ];
    await world.seed({
      id: TASK_CLOSED,
      title: 'Old chore',
      status: 'done',
      overrides: { projectId: PROJECT_ALPHA, closed: true },
    });
    const { user } = render();
    await user.click(await within(await alpha()).findByRole('button', { name: 'Delete Alpha' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete Alpha?' }));

    expect(
      await dialog.findByText('1 open task, 1 closed task, and the epic Launch.'),
    ).toBeInTheDocument();
    expect(
      dialog.getByText('The epic Launch is deleted either way. Moved tasks stay without an epic.'),
    ).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Delete project' })).toBeEnabled();
  });

  it('[web-083] a running task keeps Delete project disabled, is named with its machine, and frees it when it ends', async () => {
    const task = await world.seed({
      id: TASK_CLOSED,
      title: 'Rebuild the index',
      status: 'running',
      overrides: { projectId: PROJECT_ALPHA, machine: 'laptop' },
    });
    const { user } = render();
    await user.click(await within(await alpha()).findByRole('button', { name: 'Delete Alpha' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete Alpha?' }));

    const notice = within(await dialog.findByRole('alert'));
    expect(notice.getByText('A task in this project is running')).toBeInTheDocument();
    expect(notice.getByRole('listitem')).toHaveTextContent('Rebuild the index · Running on laptop');
    expect(notice.getByRole('link', { name: 'Rebuild the index' })).toHaveAttribute(
      'href',
      `/tasks/${TASK_CLOSED}`,
    );
    const remove = dialog.getByRole('button', { name: 'Delete project' });
    expect(remove).toBeDisabled();
    expect(remove).toHaveAccessibleDescription('A task in this project is running');

    task.status = 'needs-me';
    await act(async () => void window.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(remove).toBeEnabled());
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('[web-083] a project with only a directory asks what happens to it', async () => {
    world.tasks = [];
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', projectId: PROJECT_BRAVO }];
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Delete Bravo' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    expect(within(dialog).getAllByRole('radio')).toHaveLength(2);
  });

  it('[web-083] Cancel closes the confirmation without deleting', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Delete Bravo' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(0);
  });

  it('[web-083] a refused delete keeps the confirmation open with its own sentence', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Delete Bravo' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    world.rows = world.rows.filter((row) => row.id !== PROJECT_BRAVO);
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    const sentence = 'The project could not be deleted. It no longer exists on this server.';
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);
    expect(screen.getByRole('dialog', { name: 'Delete Bravo?' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Delete project' })).toBeEnabled();
  });

  it('[web-083] [web-392] a failed check says why beside the row and in a toast and opens no confirmation', async () => {
    intercept((url) =>
      url.pathname === listClientTasksRoute.path && url.searchParams.has('project')
        ? failing()
        : null,
    );
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Delete Bravo' }),
    );

    const sentence = 'The project could not be checked. The server could not finish the request.';
    const message = await within(await rowOf('Bravo')).findByText(sentence);
    expect(message.closest('.rumo-save-mark')).toHaveAttribute('data-state', 'failed');
    expect(toastOf()).toHaveTextContent(sentence);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(writesTo(deleteClientProjectRoute.path)).toHaveLength(0);

    await user.click(within(await rowOf('Alpha')).getByRole('button', { name: 'Archive Alpha' }));
    await waitFor(() =>
      expect(within(screen.getByRole('main')).queryByText(sentence)).not.toBeInTheDocument(),
    );
  });
});

describe('Settings › Projects states', () => {
  it('[web-083] shows a placeholder while the projects load', async () => {
    let release: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const answer = world.fetch.getMockImplementation();
    intercept((url) => (url.pathname === listClientProjectsRoute.path ? pending : null));
    render();

    expect(await screen.findByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /^Projects of / })).not.toBeInTheDocument();
    release(await (answer?.('/api/client/projects/list', {}) ?? failing()));
    expect(await screen.findByRole('list', { name: /^Projects of / })).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('[web-083] a failed load offers Try again and recovers', async () => {
    let failed = true;
    intercept((url) =>
      url.pathname === listClientProjectsRoute.path && failed ? failing() : null,
    );
    const { user } = render();

    expect(await screen.findByText('The projects could not be loaded.')).toBeInTheDocument();
    failed = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await rowOf('Alpha')).toBeInTheDocument();
    expect(screen.queryByText('The projects could not be loaded.')).not.toBeInTheDocument();
  });

  it('[web-083] a server without projects says so and offers no actions', async () => {
    world.features = ['schedules'];
    render();

    expect(
      await screen.findByText(
        'This server does not offer projects. Update the server to manage them here.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New project' })).not.toBeInTheDocument();
  });

  it('[web-083] with two servers each one gets its own section and its own New project', async () => {
    const other = new ProjectsWorld({ session: 'not-required' });
    other.features = ['projects'];
    await other.seedProjects([
      { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
      { id: PROJECT_BRAVO, name: 'Remote only', icon: null, isDefault: false },
    ]);
    const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
    if (!added.ok) throw new Error('the server was not added');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL, init?: RequestInit) =>
        (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? other : world).fetch(
          input,
          init,
        ),
      ),
    );
    const check: ConnectionCheck = async (server, transport) =>
      (server.id === added.entry.id ? other : world).check(server, transport);
    renderApp({
      path: '/settings/projects',
      registry,
      check,
      inspectKeys: alreadyUnlocked,
      clock: frozenClock,
    });

    await screen.findByText('Remote only');
    const remote = await screen.findByRole('region', { name: 'Server B' });
    expect(within(remote).queryByText('Alpha')).not.toBeInTheDocument();
    expect(within(remote).getByRole('button', { name: 'New project' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'New project' })).toHaveLength(2);
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
  });
});

describe('Settings › Projects keyboard and busy behaviour', () => {
  it('[web-083] focus returns to Rename after a saved rename and after Escape', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Rename Bravo' }),
    );
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('button', { name: 'Rename Bravo' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Rename Bravo' }));
    await user.type(screen.getByRole('textbox', { name: 'Name' }), '2{Enter}');
    expect(await screen.findByRole('button', { name: 'Rename Bravo2' })).toHaveFocus();
  });

  it('[web-083] a cancelled rename clears the not-saved mark', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Rename Bravo' }),
    );
    world.rows = world.rows.filter((row) => row.id !== PROJECT_BRAVO);
    await user.type(screen.getByRole('textbox', { name: 'Name' }), '2{Enter}');
    expect(await inPlace('Not saved. Try again.')).toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(await screen.findByRole('button', { name: 'Rename Bravo' })).toBeInTheDocument();
    expect(screen.queryAllByText('Not saved. Try again.')).toHaveLength(1);
    expect(toastOf()).toHaveTextContent('Not saved. Try again.');
  });

  it('[web-083] archiving focuses the moved row Unarchive and unarchiving focuses its Archive', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Archive Bravo' }),
    );
    expect(await screen.findByRole('button', { name: 'Unarchive Bravo' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Unarchive Bravo' }));
    expect(await screen.findByRole('button', { name: 'Archive Bravo' })).toHaveFocus();
  });

  it('[web-083] deleting a project focuses the glyph of a neighbouring row', async () => {
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Delete Bravo' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(screen.queryByText('Bravo')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Change icon for Alpha' })).toHaveFocus(),
    );
  });

  it('[web-083] deleting the last project of the page focuses New project', async () => {
    world.rows = world.rows.filter((row) => row.id !== PROJECT_ALPHA && row.id !== PROJECT_HOME_ID);
    world.tasks = [];
    const { user } = render();
    await user.click(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Delete Bravo' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'New project' })).toHaveFocus());
  });

  it('[web-083] Escape closes the icon picker and keeps focus on the glyph', async () => {
    const { user } = render();
    const glyph = await screen.findByRole('button', { name: 'Add an icon to Bravo' });
    await user.click(glyph);
    expect(await screen.findByRole('button', { name: 'No icon' })).toBeVisible();
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('button', { name: 'No icon' })).toBeNull());
    expect(glyph).toHaveFocus();
  });

  it('[web-083] the glyph carries a Change icon tooltip', async () => {
    const { user } = render();
    await user.hover(await screen.findByRole('button', { name: 'Add an icon to Bravo' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Change icon');
  });

  it('[web-083] a second press of Archive while it is in flight sends one request', async () => {
    let sent = 0;
    intercept((url) => {
      if (url.pathname !== archiveClientProjectRoute.path) return null;
      sent += 1;
      return new Promise<Response>(() => undefined);
    });
    const { user } = render();
    await user.dblClick(
      await within(await rowOf('Bravo')).findByRole('button', { name: 'Archive Bravo' }),
    );

    expect(sent).toBe(1);
  });

  it('[web-083] a second press of Unarchive while it is in flight sends one request', async () => {
    world.rows.push({
      id: PROJECT_OLD,
      name: 'Old API',
      icon: null,
      isDefault: false,
      archived: true,
    });
    let sent = 0;
    intercept((url) => {
      if (url.pathname !== unarchiveClientProjectRoute.path) return null;
      sent += 1;
      return new Promise<Response>(() => undefined);
    });
    const { user } = render();
    await user.dblClick(await screen.findByRole('button', { name: 'Unarchive Old API' }));

    expect(sent).toBe(1);
  });

  it('[web-083] a viewed server that is locked keeps its heading and asks to unlock it', async () => {
    const other = new ProjectsWorld({ session: 'not-required' });
    other.features = ['projects'];
    const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
    if (!added.ok) throw new Error('the server was not added');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL, init?: RequestInit) =>
        (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? other : world).fetch(
          input,
          init,
        ),
      ),
    );
    const check: ConnectionCheck = async (server, transport) =>
      (server.id === added.entry.id ? other : world).check(server, transport);
    const inspectKeys: KeyInspector = async (input) =>
      input.serverId === added.entry.id
        ? { status: 'locked', owner: 'owner', keyId: 'key' }
        : alreadyUnlocked(input);
    renderApp({ path: '/settings/projects', registry, check, inspectKeys, clock: frozenClock });

    await screen.findByText('Unlock Server B to manage its projects.');
    const locked = await screen.findByRole('region', { name: 'Server B' });
    expect(within(locked).queryByRole('button', { name: 'New project' })).not.toBeInTheDocument();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
  });

  it('[web-083] focus returns to Delete when the confirmation closes without deleting', async () => {
    const { user } = render();
    const open = async () => {
      await user.click(await screen.findByRole('button', { name: 'Delete Bravo' }));
      return screen.findByRole('dialog', { name: 'Delete Bravo?' });
    };
    const dialog = await open();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete Bravo' })).toHaveFocus());

    await open();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete Bravo' })).toHaveFocus());
  });

  it('[web-083] focus returns to Delete when the check fails', async () => {
    intercept((url) =>
      url.pathname === listClientTasksRoute.path && url.searchParams.has('project')
        ? failing()
        : null,
    );
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'Delete Bravo' }));

    await inPlace('The project could not be checked. The server could not finish the request.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete Bravo' })).toHaveFocus());
  });

  it('[web-083] focus returns to Archive when archiving fails', async () => {
    const { user } = render();
    const button = await screen.findByRole('button', { name: 'Archive Bravo' });
    world.rows = world.rows.filter((row) => row.id !== PROJECT_BRAVO);
    await user.click(button);
    await inPlace('Not saved. Try again.');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Archive Bravo' })).toHaveFocus(),
    );
  });

  it('[web-083] focus returns to Unarchive when unarchiving fails', async () => {
    world.rows.push({
      id: PROJECT_OLD,
      name: 'Old API',
      icon: null,
      isDefault: false,
      archived: true,
    });
    const { user } = render();
    const button = await screen.findByRole('button', { name: 'Unarchive Old API' });
    world.rows = world.rows.filter((row) => row.id !== PROJECT_OLD);
    await user.click(button);

    await inPlace('Not saved. Try again.');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Unarchive Old API' })).toHaveFocus(),
    );
  });
});

describe('the project page actions', () => {
  const openPage = (id: string) => render(`/settings/projects/${id}`);
  const button = (name: string) => screen.findByRole('button', { name });

  it('[web-579] the default project offers no Archive and no Delete', async () => {
    openPage(PROJECT_HOME_ID);

    expect(await screen.findByRole('button', { name: /^Rename / })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Archive|Delete) / })).not.toBeInTheDocument();
  });

  it('[web-579] Archive and Unarchive keep the page and show the new state', async () => {
    const { user, router } = openPage(PROJECT_BRAVO);

    await user.click(await button('Archive Bravo'));

    await waitFor(async () => expect(await button('Unarchive Bravo')).toHaveFocus());
    expect(screen.getByText(/^Archived \d/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change icon for Bravo' })).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/settings/projects/${PROJECT_BRAVO}`);

    await user.click(await button('Unarchive Bravo'));
    await waitFor(async () => expect(await button('Archive Bravo')).toHaveFocus());
    expect(writesTo(unarchiveClientProjectRoute.path)).toHaveLength(1);
  });

  it('[web-579] a refused archive says it was not saved on the page', async () => {
    const { user } = openPage(PROJECT_BRAVO);
    const archive = await button('Archive Bravo');
    world.rows = world.rows.filter((row) => row.id !== PROJECT_BRAVO);
    await user.click(archive);

    expect(await inPlace('Not saved. Try again.')).toBeInTheDocument();
  });

  it('[web-579] Rename on the page saves the sealed name and returns to the button', async () => {
    const { user } = openPage(PROJECT_BRAVO);
    await user.click(await button('Rename Bravo'));
    const field = screen.getByRole('textbox', { name: 'Name' });
    expect(field).toHaveValue('Bravo');
    await user.clear(field);
    await user.type(field, 'Delta{Enter}');

    await waitFor(async () => expect(await button('Rename Delta')).toHaveFocus());
    const sent = writesTo(updateClientProjectRoute.path)[0]?.body ?? {};
    expect(
      await open(await OWNER_KEYS, bindings.projectName(PROJECT_BRAVO), String(sent.name)),
    ).toBe('Delta');
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('[web-579] Delete confirms, goes to the list and focuses a neighbouring row', async () => {
    const { user, router } = openPage(PROJECT_BRAVO);
    await user.click(await button('Delete Bravo'));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/projects'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Change icon for Alpha' })).toHaveFocus(),
    );
  });

  it('[web-579] a refused delete keeps the confirmation open on the page', async () => {
    const { user, router } = openPage(PROJECT_BRAVO);
    await user.click(await button('Delete Bravo'));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Bravo?' });
    world.rows = world.rows.filter((row) => row.id !== PROJECT_BRAVO);
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The project could not be deleted. It no longer exists on this server.',
    );
    expect(router.state.location.pathname).toBe(`/settings/projects/${PROJECT_BRAVO}`);
  });

  it('[web-579] a phone keeps the actions of the page in one menu', async () => {
    media.phone = true;
    const { user } = openPage(PROJECT_BRAVO);
    await user.click(await button('Actions of Bravo'));

    for (const name of ['Rename', 'Archive', 'Delete']) {
      expect(await screen.findByRole('menuitem', { name })).toBeInTheDocument();
    }
  });

  it('[web-579] the page of the default project carries its Default badge', async () => {
    world.rows = world.rows.map((row) => (row.isDefault ? { ...row, name: 'Home' } : row));
    openPage(PROJECT_HOME_ID);

    expect(await screen.findByText('Default')).toBeInTheDocument();
  });
});
