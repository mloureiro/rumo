import { forkClientTaskRoute } from '@rumo/contract';
import { MantineProvider } from '@mantine/core';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '../src/components/ConfirmDialog.js';
import { frozenClock, isoAt, minutes } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { chooseEpic, chooseProject, column, openScope } from './scope.js';
import { advance, silentServer } from './silent-server.js';
import { chooseTaskMenuItem } from './task-menu.js';
import { DIRECTORY_DOCS, DIRECTORY_REPO, SESSION } from './task-world.js';
import { openTwoServers } from './two-servers.js';

const EPIC_LAUNCH = '55555555-5555-4555-8555-555555555551';
const DIRECTORY_NOTES = '99999999-9999-4999-8999-999999999991';
const SUBMIT_KEYS = '{Meta>}{Enter}{/Meta}{Control>}{Enter}{/Control}';

const silentLine = (button: string, server = 'localhost'): string =>
  `${server} is not answering. ${button} works again when it answers.`;

let world: ProjectsWorld;

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = [
    'projects',
    'directories',
    'project-directories',
    'machine-presence',
    'epics',
    'epics-without-task',
    'transcripts',
    'forks',
    'apply-polish',
  ];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC_LAUNCH, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
  ];
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop', projectId: PROJECT_ALPHA },
    { id: DIRECTORY_DOCS, path: '/work/docs', machine: 'laptop', projectId: PROJECT_ALPHA },
    { id: DIRECTORY_NOTES, path: '/work/notes', machine: 'laptop', projectId: PROJECT_HOME_ID },
  ];
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface Filled {
  readonly button: HTMLElement;
  readonly field?: HTMLElement;
  readonly keys?: string;
  stays(): void;
}

interface Row {
  readonly name: string;
  readonly label: string;
  readonly path?: string;
  fill(user: UserEvent): Promise<Filled>;
}

const dialogNamed = (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name });

const buttonIn = (scope: HTMLElement, name: string): HTMLElement =>
  within(scope).getByRole('button', { name });

const type = async (
  user: UserEvent,
  scope: HTMLElement,
  label: string,
  text: string,
): Promise<HTMLElement> => {
  const field = within(scope).getByRole('textbox', { name: label });
  await user.clear(field);
  await user.type(field, text);
  return field;
};

const openNewTask = async (user: UserEvent): Promise<HTMLElement> => {
  await user.click(await screen.findByRole('button', { name: 'New task' }));
  const dialog = await dialogNamed('New task');
  await user.type(within(dialog).getByRole('textbox', { name: 'Prompt' }), 'Fix the badge');
  return dialog;
};

const epicForm = async (user: UserEvent): Promise<Filled> => {
  const dialog = await dialogNamed('New epic');
  const field = await type(user, dialog, 'Name', 'Payments');
  return {
    button: buttonIn(dialog, 'Create epic'),
    field,
    keys: '{Enter}',
    stays: () => expect(field).toHaveValue('Payments'),
  };
};

const seedProposal = () =>
  world.seed({
    id: 't1',
    title: 'Proposed',
    status: 'backlog',
    prompt: 'Original text',
    overrides: { proposed: true, createdBy: 'agent' },
  });

const composerWith = async (
  user: UserEvent,
  reply: string,
  button: string,
): Promise<{ readonly field: HTMLElement; readonly panel: HTMLElement; button: HTMLElement }> => {
  const panel = await screen.findByRole('region', { name: 'Task actions' });
  const field = await within(panel).findByRole('textbox', { name: 'Reply' });
  await user.type(field, reply);
  return { field, panel, button: buttonIn(panel, button) };
};

const ROWS: readonly Row[] = [
  {
    name: 'New task',
    label: 'Create task',
    fill: async (user) => {
      const dialog = await openNewTask(user);
      const prompt = within(dialog).getByRole('textbox', { name: 'Prompt' });
      const field = await type(user, dialog, 'Title (optional)', 'Badge fix');
      return {
        button: buttonIn(dialog, 'Create task'),
        field,
        keys: `{Enter}${SUBMIT_KEYS}`,
        stays: () => {
          expect(prompt).toHaveValue('Fix the badge');
          expect(field).toHaveValue('Badge fix');
        },
      };
    },
  },
  {
    name: 'New epic from New task',
    label: 'Create epic',
    fill: async (user) => {
      await chooseProject(user, 'Alpha');
      const dialog = await openNewTask(user);
      await user.click(within(dialog).getByRole('button', { name: 'More options' }));
      await user.click(await within(dialog).findByRole('combobox', { name: /^Epic: / }));
      await user.click(await screen.findByRole('option', { name: 'New epic…' }));
      return epicForm(user);
    },
  },
  {
    name: 'New epic from the scope menu',
    label: 'Create epic',
    fill: async (user) => {
      await chooseProject(user, 'Alpha');
      const epics = await column(await openScope(user), 'Epic · Alpha');
      await user.click(await within(epics).findByRole('button', { name: 'New epic…' }));
      return epicForm(user);
    },
  },
  {
    name: 'New project',
    label: 'Create project',
    fill: async (user) => {
      const projects = await column(await openScope(user), 'Project');
      await user.click(await within(projects).findByRole('button', { name: 'New project…' }));
      const dialog = await dialogNamed('New project');
      const field = await type(user, dialog, 'Name', 'Charlie');
      return {
        button: buttonIn(dialog, 'Create project'),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('Charlie'),
      };
    },
  },
  {
    name: 'Fork',
    label: 'Fork',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({
        id: 't1',
        title: 'Parent',
        status: 'done',
        overrides: { sessionId: SESSION, directoryId: DIRECTORY_REPO, machine: 'laptop' },
      });
      await chooseTaskMenuItem(user, 'Fork');
      const dialog = await dialogNamed('Fork');
      const text = await type(user, dialog, 'Instructions', 'Second pass');
      const field = await type(user, dialog, 'Title', 'Follow-up');
      return {
        button: buttonIn(dialog, 'Fork'),
        field,
        keys: '{Enter}',
        stays: () => {
          expect(text).toHaveValue('Second pass');
          expect(field).toHaveValue('Follow-up');
        },
      };
    },
  },
  {
    name: 'Edit prompt',
    label: 'Save',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({ id: 't1', title: 'Old title', status: 'backlog', prompt: 'Old text' });
      await chooseTaskMenuItem(user, 'Edit prompt');
      const dialog = await dialogNamed('Edit prompt');
      const field = await type(user, dialog, 'Title', 'New title');
      return {
        button: buttonIn(dialog, 'Save'),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('New title'),
      };
    },
  },
  {
    name: 'Polish',
    label: 'Apply prompt',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({ id: 'parent-1', title: 'Rough', status: 'backlog', prompt: 'rough' });
      await world.seed({
        id: 't1',
        title: 'Polish: Rough',
        status: 'needs-me',
        overrides: { parentId: 'parent-1' },
      });
      world.parentOf.set('t1', 'parent-1');
      const body = JSON.stringify({ target: 'parent-1', title: 'Sharper', prompt: 'Clearer' });
      await world.seedNotes('t1', [{ id: 'p1', author: 'agent', kind: 'polish', body }]);
      await user.click(await screen.findByRole('button', { name: 'Apply polished prompt' }));
      const dialog = await dialogNamed('Apply the polished prompt?');
      return {
        button: buttonIn(dialog, 'Apply prompt'),
        stays: () => expect(within(dialog).getByText('Sharper')).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Start proposal',
    label: 'Start',
    path: '/tasks/t1',
    fill: async (user) => {
      await seedProposal();
      const panel = await screen.findByRole('region', { name: 'Task actions' });
      await user.click(await within(panel).findByRole('button', { name: 'Start' }));
      const dialog = await dialogNamed('Start proposal: Proposed');
      const field = await type(user, dialog, 'Prompt', 'Sharper text');
      return {
        button: buttonIn(dialog, 'Start'),
        field,
        keys: SUBMIT_KEYS,
        stays: () => expect(field).toHaveDisplayValue(/Sharper text/),
      };
    },
  },
  {
    name: 'Take back',
    label: 'Take back',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({
        id: 't1',
        title: 'Quiet',
        status: 'running',
        overrides: { lastActiveAt: isoAt(-minutes(21)) },
      });
      await user.click(await screen.findByRole('button', { name: 'Take back' }));
      const dialog = await dialogNamed('Take the task back?');
      return {
        button: buttonIn(dialog, 'Take back'),
        stays: () => expect(dialog).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Runs on confirmation',
    label: 'Drop session and change',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({
        id: 't1',
        title: 'Has session',
        status: 'needs-me',
        overrides: {
          projectId: PROJECT_ALPHA,
          directoryId: DIRECTORY_REPO,
          machine: 'laptop',
          sessionId: SESSION,
        },
      });
      await user.click(await screen.findByRole('combobox', { name: 'Runs on: laptop /work/repo' }));
      await user.click(await screen.findByRole('option', { name: '/work/docs' }));
      const dialog = await dialogNamed('Change where it runs');
      return {
        button: buttonIn(dialog, 'Drop session and change'),
        stays: () => expect(within(dialog).getByText(/\/work\/docs/)).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Delete epic',
    label: 'Delete epic',
    fill: async (user) => {
      await chooseProject(user, 'Alpha');
      await chooseEpic(user, 'Launch');
      const line = await screen.findByRole('region', { name: 'Chosen epic' });
      await user.click(within(line).getByRole('button', { name: 'Delete' }));
      const dialog = await dialogNamed('Delete epic');
      return {
        button: buttonIn(dialog, 'Delete epic'),
        stays: () => expect(within(dialog).getByText(/Launch is removed/)).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Move folder',
    label: 'Move with them',
    path: `/settings/projects/${PROJECT_ALPHA}`,
    fill: async (user) => {
      world.directoryUse.set(DIRECTORY_NOTES, 'tasks');
      const add = await screen.findByRole('button', { name: 'Add directory' });
      await waitFor(() => expect(add).toBeEnabled());
      await user.click(add);
      await user.click(await screen.findByRole('option', { name: /\/work\/notes/ }));
      const dialog = await dialogNamed('Move /work/notes to Alpha?');
      return {
        button: buttonIn(dialog, 'Move with them'),
        stays: () => expect(dialog).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'the composer with a reply',
    label: 'Send & continue',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({ id: 't1', title: 'Needs a reply', status: 'needs-me' });
      const { field, button } = await composerWith(user, 'half typed', 'Send & continue');
      return {
        button,
        field,
        keys: SUBMIT_KEYS,
        stays: () => expect(field).toHaveValue('half typed'),
      };
    },
  },
  {
    name: 'the composer with an answer to a question',
    label: 'Submit answer',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({
        id: 't1',
        title: 'Asking',
        status: 'needs-me',
        overrides: { openQuestion: true },
      });
      const questions = [
        {
          header: 'Colour',
          question: 'Which colour?',
          multiSelect: false,
          options: [{ label: 'Red' }, { label: 'Blue' }],
        },
      ];
      await world.seedNotes('t1', [
        { id: 'q1', author: 'agent', kind: 'question', body: 'Questions', questions },
      ]);
      const radio = await screen.findByRole('radio', { name: /Blue/ });
      await user.click(radio);
      const { field, button } = await composerWith(user, 'and darker', 'Submit answer');
      return {
        button,
        field,
        keys: SUBMIT_KEYS,
        stays: () => {
          expect(radio).toBeChecked();
          expect(field).toHaveValue('and darker');
        },
      };
    },
  },
];

const open = (path = '/') => {
  const server = silentServer({ check: world.check, fetch: world.fetch });
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({ path, check: server.check, clock: frozenClock });
  return { ...view, server };
};

const writes = (): number =>
  world.fetch.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET').length;

describe('a button that sends while its server is silent', () => {
  it.each(ROWS)(
    '[web-629] waits in $name and keeps what was typed and picked',
    async ({ path, label, fill }) => {
      const { user, server } = open(path);
      const { button, field, keys, stays } = await fill(user);
      expect(screen.queryByText(silentLine(label))).toBeNull();

      await server.fallSilent();

      stays();
      expect(screen.getByText(silentLine(label))).toBeInTheDocument();
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(silentLine(label));
      if (field !== undefined && keys !== undefined) {
        const before = writes();
        await user.type(field, keys);
        await advance(100);
        expect(writes()).toBe(before);
      }

      await server.answerAgain();

      await waitFor(() => expect(screen.queryByText(silentLine(label))).toBeNull());
      expect(button).toBeEnabled();
    },
  );

  it('[web-629] shows the reason under the failure of the last try', async () => {
    world.failCommand = forkClientTaskRoute.path;
    const { user, server } = open('/tasks/t1');
    const { button } = await ROWS.find((row) => row.name === 'Fork')!.fill(user);
    await user.click(button);
    const failure = await screen.findByText(/could not be/, { selector: '[role="alert"] span' });

    await server.fallSilent();

    const line = screen.getByText(silentLine('Fork'));
    expect(failure.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('[web-629] names the server of a List row, and ignores the silence of the current one', async () => {
    const view = await openTwoServers('/list?status=running', {
      id: 'b1',
      title: 'Quiet on B',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(21)) },
    });
    const own = silentServer({ check: view.a.check, fetch: view.a.fetch });
    vi.spyOn(view.a, 'check').mockImplementation(own.check);
    const other = silentServer({ check: view.b.check, fetch: view.b.fetch });
    vi.spyOn(view.b, 'check').mockImplementation(other.check);
    const row = await screen.findByRole('listitem', { name: 'Quiet on B' });
    await view.user.click(within(row).getByRole('button', { name: 'Take back' }));
    const dialog = await dialogNamed('Take the task back?');
    const confirm = buttonIn(dialog, 'Take back');

    await own.fallSilent();
    expect(
      screen.getByText('localhost is not answering. Rumo retries on its own.'),
    ).toBeInTheDocument();
    expect(confirm).toBeEnabled();

    await other.fallSilent();
    expect(confirm).toBeDisabled();
    expect(confirm).toHaveAccessibleDescription(silentLine('Take back', 'Server B'));
  });
});

describe('ConfirmDialog', () => {
  it('[web-629] gives the focus back to a confirm that was blocked', async () => {
    const dialog = (blocked: string | null) => (
      <MantineProvider env="test">
        <ConfirmDialog
          opened
          title="Delete"
          onClose={() => undefined}
          confirmLabel="Delete it"
          confirmIcon={null}
          onConfirm={() => undefined}
          blocked={blocked}
        >
          It goes.
        </ConfirmDialog>
      </MantineProvider>
    );
    const view = render(dialog(null));
    const confirm = await screen.findByRole('button', { name: 'Delete it' });
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    act(() => confirm.focus());
    view.rerender(dialog('Home is not answering.'));
    // Chromium drops the focus of a button that turns disabled; the test DOM keeps it.
    act(() => (document.activeElement as HTMLElement).blur());

    view.rerender(dialog(null));

    expect(confirm).toHaveFocus();
  });
});
