import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { forkClientTaskRoute } from '@rumo/contract';
import { deriveKeys, generateDataKey } from '@rumo/sealing';
import { MantineProvider } from '@mantine/core';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '../src/components/ConfirmDialog.js';
import { writeStoredKeys } from '../src/keys/stored-keys.js';
import { frozenClock, isoAt, minutes } from './board-world.js';
import { CONFIG_ALL, FakeBoard, fixedRegistry } from './fake-board.js';
import { GOLDEN, KeyBoard, PAIR_CODE, TEST_KDF } from './key-board.js';
import { rowOf } from './page-helpers.js';
import { PASSPHRASE, TOKEN } from './pages-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { chooseEpic, chooseProject, column, openScope } from './scope.js';
import { advance, silentServer } from './silent-server.js';
import { chooseTaskMenuItem } from './task-menu.js';
import { DIRECTORY_DOCS, DIRECTORY_REPO, SESSION } from './task-world.js';
import { openTwoServers } from './two-servers.js';
import { UpdatesWorld, updateState } from './updates-world.js';

const EPIC_LAUNCH = '55555555-5555-4555-8555-555555555551';
const DIRECTORY_NOTES = '99999999-9999-4999-8999-999999999991';
const SCHEDULE = '66666666-6666-4666-8666-666666666661';
const HOME = { id: 'srv-1', name: 'Local', url: 'http://localhost/' };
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
    'schedules',
    'devices',
    'board-export',
    'title-rules',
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
  Reflect.deleteProperty(navigator, 'credentials');
  sessionStorage.clear();
});

interface Filled {
  readonly button: HTMLElement;
  readonly field?: HTMLElement;
  readonly keys?: string;
  stays(): void;
}

interface Arrived {
  readonly user: UserEvent;
  readonly server: ReturnType<typeof silentServer>;
  readonly fetch: FakeBoard['fetch'];
}

interface Row {
  readonly name: string;
  readonly label: string;
  readonly path?: string;
  readonly server?: string;
  readonly covers?: readonly string[];
  arrive?(): Arrived | Promise<Arrived>;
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
  const dialog = await dialogNamed(/^New epic in /);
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

const atGate = (board: KeyBoard): Arrived => {
  const server = silentServer({ fetch: board.fetch });
  vi.stubGlobal('fetch', board.fetch);
  const view = renderApp({
    check: 'real',
    inspectKeys: 'real',
    kdf: TEST_KDF,
    registry: fixedRegistry([HOME]),
  });
  return { user: view.user, server, fetch: board.fetch };
};

const onSharedBoard = (board: FakeBoard, path: string): Arrived => {
  const server = silentServer({ check: board.check, fetch: board.fetch });
  vi.stubGlobal('fetch', board.fetch);
  const view = renderApp({ path, check: server.check, registry: fixedRegistry([HOME]) });
  return { user: view.user, server, fetch: board.fetch };
};

const stubPasskeys = (): void => {
  vi.stubGlobal('PublicKeyCredential', class {});
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: { create: vi.fn() },
  });
};

const enter = async (user: UserEvent, label: string, text: string): Promise<HTMLElement> => {
  const field = await screen.findByLabelText(label);
  await user.type(field, text);
  return field;
};

const gateFilled = (
  button: string,
  fields: readonly (readonly [HTMLElement, string])[],
): Filled => ({
  button: screen.getByRole('button', { name: button }),
  field: fields.at(-1)![0],
  keys: '{Enter}',
  stays: () => fields.forEach(([field, value]) => expect(field).toHaveValue(value)),
});

const setupFolderIn = (name: string | null): void => {
  world.rows = [{ id: PROJECT_HOME_ID, name, icon: null, isDefault: true, archived: false }];
  world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) }];
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop', projectId: PROJECT_HOME_ID },
  ];
};

const chooseSchedule = async (user: UserEvent, action: RegExp): Promise<void> => {
  await world.seedSchedule({ id: SCHEDULE, title: 'Nightly build' });
  const row = await rowOf('Nightly build');
  await user.click(within(row).getByRole('button', { name: action }));
};

const ROWS: readonly Row[] = [
  {
    name: 'New task',
    covers: ['new-task/NewTaskDialog.tsx'],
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
    covers: ['epics/NewEpicDialog.tsx'],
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
    covers: ['projects/NewProjectDialog.tsx'],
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
    covers: ['routes/task/PromptDialogs.tsx'],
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
    covers: ['routes/board/ProposalStartDialog.tsx'],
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
    covers: ['components/TakeBack.tsx'],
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
    covers: ['routes/task/details/PlaceRow.tsx'],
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
    covers: ['epics/EpicLine.tsx'],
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
    covers: ['projects/MoveDirectoryConfirm.tsx'],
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
  {
    name: 'Rename epic',
    label: 'Save',
    fill: async (user) => {
      await chooseProject(user, 'Alpha');
      await chooseEpic(user, 'Launch');
      const line = await screen.findByRole('region', { name: 'Chosen epic' });
      await user.click(within(line).getByRole('button', { name: 'Rename' }));
      const field = await type(user, line, 'Epic name', 'Liftoff');
      return {
        button: buttonIn(line, 'Save'),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('Liftoff'),
      };
    },
  },
  {
    name: 'Rename task title',
    label: 'Save title',
    path: '/tasks/t1',
    fill: async (user) => {
      await world.seed({ id: 't1', title: 'Old title', status: 'done' });
      await user.click(await screen.findByRole('button', { name: 'Old title' }));
      const field = await screen.findByRole('textbox', { name: 'Title' });
      await user.clear(field);
      await user.type(field, 'New title');
      return {
        button: screen.getByRole('button', { name: 'Save title' }),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('New title'),
      };
    },
  },
  {
    name: 'Rename project',
    label: 'Save name',
    path: '/settings/projects',
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Rename Alpha' }));
      const field = screen.getByRole('textbox', { name: 'Name' });
      await user.clear(field);
      await user.type(field, 'Gamma');
      return {
        button: screen.getByRole('button', { name: 'Save name' }),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('Gamma'),
      };
    },
  },
  {
    name: 'Edit schedule',
    label: 'Save schedule',
    path: '/automation',
    covers: ['routes/automation/ScheduleEditDialog.tsx'],
    fill: async (user) => {
      await chooseSchedule(user, /^Edit /);
      const dialog = await dialogNamed('Edit schedule');
      const field = await type(user, dialog, 'Title', 'Nightly checks');
      return {
        button: buttonIn(dialog, 'Save schedule'),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('Nightly checks'),
      };
    },
  },
  {
    name: 'Delete schedule',
    label: 'Delete',
    path: '/automation',
    covers: ['routes/automation/DeleteScheduleDialog.tsx'],
    fill: async (user) => {
      await chooseSchedule(user, /^Delete /);
      const dialog = await dialogNamed('Delete schedule');
      return {
        button: buttonIn(dialog, 'Delete'),
        stays: () => expect(dialog).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Delete project',
    label: 'Delete project',
    path: '/settings/projects',
    covers: ['routes/settings/ProjectDeleteDialog.tsx'],
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Delete Alpha' }));
      const dialog = await dialogNamed('Delete Alpha?');
      const choice = within(dialog).getByRole('radio', { name: /^Delete its tasks/ });
      await user.click(choice);
      return {
        button: buttonIn(dialog, 'Delete project'),
        stays: () => expect(choice).toBeChecked(),
      };
    },
  },
  {
    name: 'Add passkey',
    label: 'Add passkey',
    path: '/settings/devices',
    covers: ['routes/settings/PasskeysSection.tsx', 'routes/settings/settings-parts.tsx'],
    fill: async (user) => {
      stubPasskeys();
      await user.click(await screen.findByRole('button', { name: 'Add passkey' }));
      const dialog = await screen.findByRole('dialog');
      const field = await type(user, dialog, 'Name', 'Phone key');
      return {
        button: buttonIn(dialog, 'Add passkey'),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('Phone key'),
      };
    },
  },
  {
    name: 'Remove passkey',
    label: 'Remove passkey',
    path: '/settings/devices',
    fill: async (user) => {
      world.passkeys = [{ id: 'cred-1', name: 'Laptop key' }];
      const row = await rowOf('Laptop key');
      await user.click(within(row).getByRole('button', { name: /Remove/ }));
      const dialog = await dialogNamed('Remove Laptop key?');
      return {
        button: buttonIn(dialog, 'Remove passkey'),
        stays: () => expect(dialog).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Delete account',
    label: 'Delete account',
    path: '/settings/account',
    covers: ['routes/settings/AccountPanel.tsx'],
    fill: async (user) => {
      await screen.findByRole('button', { name: 'Export' });
      await user.click(screen.getByRole('button', { name: 'Delete account' }));
      const dialog = await screen.findByRole('dialog');
      const field = await type(user, dialog, 'Type your username', 'owner');
      return {
        button: buttonIn(dialog, 'Delete account'),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('owner'),
      };
    },
  },
  {
    name: 'Your data',
    label: 'Export',
    path: '/settings/account',
    fill: async () => {
      const button = await screen.findByRole('button', { name: 'Export' });
      return {
        button,
        stays: () => expect(screen.getByRole('button', { name: 'Import' })).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Revoke machine',
    label: 'Revoke machine',
    path: '/settings/machines/laptop',
    covers: ['routes/settings/MachineDetailPage.tsx'],
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Revoke machine' }));
      const dialog = await dialogNamed('Revoke laptop?');
      return {
        button: buttonIn(dialog, 'Revoke machine'),
        stays: () => expect(dialog).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Revoke device',
    label: 'Revoke device',
    path: '/settings/devices',
    covers: ['routes/settings/DevicesPanel.tsx'],
    fill: async (user) => {
      world.devices = [
        {
          keyId: '0000000000000001',
          label: 'Old phone',
          kind: 'paired',
          createdAt: isoAt(-minutes(60)),
          lastUsedAt: null,
        },
      ];
      const row = await rowOf('Old phone');
      await user.click(within(row).getByRole('button', { name: /Revoke/ }));
      const dialog = await dialogNamed('Revoke Old phone?');
      return {
        button: buttonIn(dialog, 'Revoke device'),
        stays: () => expect(dialog).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Update now',
    label: 'Update now',
    covers: ['routes/settings/UpdatesPanel.tsx'],
    arrive: async () => {
      const updates = new UpdatesWorld();
      updates.update = updateState({ latest: { server: '0.0.2', web: null } });
      await updates.seed({ id: 'task-a', title: 'Running', status: 'running' });
      const server = silentServer({ check: updates.check, fetch: updates.fetch });
      vi.stubGlobal('fetch', updates.fetch);
      const { user } = renderApp({
        path: '/settings/updates',
        check: server.check,
        clock: frozenClock,
      });
      return { user, server, fetch: updates.fetch };
    },
    fill: async (user) => {
      await screen.findByRole('link', { name: 'Running' });
      await user.click(screen.getByRole('button', { name: 'Update now' }));
      const dialog = await dialogNamed('Update now?');
      return {
        button: buttonIn(dialog, 'Update now'),
        stays: () => expect(dialog).toBeInTheDocument(),
      };
    },
  },
  {
    name: 'Add machine',
    label: 'Add machine',
    path: '/settings/machines',
    covers: ['routes/settings/IssueMachineDialog.tsx'],
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Add machine' }));
      const dialog = await dialogNamed('Add machine');
      const name = await type(user, dialog, 'Name', 'build-1');
      const field = await enter(user, 'Passphrase', PASSPHRASE);
      return {
        button: buttonIn(dialog, 'Add machine'),
        field,
        keys: '{Enter}',
        stays: () => {
          expect(name).toHaveValue('build-1');
          expect(field).toHaveValue(PASSPHRASE);
        },
      };
    },
  },
  {
    name: 'Reissue token',
    label: 'Reissue token',
    path: '/settings/machines/laptop',
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Reissue token' }));
      const dialog = await dialogNamed('Reissue token for laptop?');
      const field = await enter(user, 'Passphrase', PASSPHRASE);
      return {
        button: buttonIn(dialog, 'Reissue token'),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue(PASSPHRASE),
      };
    },
  },
  {
    name: 'Save rules',
    label: 'Save rules',
    path: '/settings/titles',
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Add rule' }));
      const field = await enter(user, 'Pattern 1', 'one');
      await user.type(screen.getByRole('textbox', { name: /Labels.*1/ }), 'x');
      return {
        button: screen.getByRole('button', { name: 'Save rules' }),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('one'),
      };
    },
  },
  {
    name: 'Change passphrase',
    label: 'Change passphrase',
    path: '/settings/encryption',
    fill: async (user) => {
      const current = await enter(user, 'Current passphrase', PASSPHRASE);
      const next = await enter(user, 'New passphrase', 'a brand new passphrase');
      const field = await enter(user, 'Confirm new passphrase', 'a brand new passphrase');
      return {
        button: screen.getByRole('button', { name: 'Change passphrase' }),
        field,
        keys: '{Enter}',
        stays: () => {
          expect(current).toHaveValue(PASSPHRASE);
          expect(next).toHaveValue('a brand new passphrase');
          expect(field).toHaveValue('a brand new passphrase');
        },
      };
    },
  },
  {
    name: 'Add project in set-up',
    label: 'Add project',
    path: '/setup',
    fill: async (user) => {
      setupFolderIn(null);
      const field = await enter(user, 'Project name', 'rumo');
      return {
        button: screen.getByRole('button', { name: 'Add project' }),
        field,
        keys: '{Enter}',
        stays: () => expect(field).toHaveValue('rumo'),
      };
    },
  },
  {
    name: 'the first task in set-up',
    label: 'Create task',
    path: '/setup',
    fill: async (user) => {
      setupFolderIn('rumo');
      const form = await screen.findByRole('form', { name: 'First task' });
      const field = await type(user, form, 'Prompt', 'Say hello');
      return {
        button: buttonIn(form, 'Create task'),
        field,
        keys: SUBMIT_KEYS,
        stays: () => expect(field).toHaveValue('Say hello'),
      };
    },
  },
  {
    name: 'Unlock',
    label: 'Unlock',
    server: HOME.name,
    arrive: () => atGate(new KeyBoard()),
    fill: async (user) => {
      const field = await enter(user, 'Passphrase', 'correct ho');
      return gateFilled('Unlock', [[field, 'correct ho']]);
    },
  },
  {
    name: 'Recover',
    label: 'Set passphrase and open',
    server: HOME.name,
    arrive: () => atGate(new KeyBoard()),
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: /recovery key instead/i }));
      const key = await enter(user, 'Recovery key', GOLDEN.recoveryKey);
      const next = await enter(user, 'New passphrase', 'a brand new passphrase');
      const again = await enter(user, 'Confirm new passphrase', 'a brand new passphrase');
      return gateFilled('Set passphrase and open', [
        [key, GOLDEN.recoveryKey],
        [next, 'a brand new passphrase'],
        [again, 'a brand new passphrase'],
      ]);
    },
  },
  {
    name: 'Set up encryption',
    label: 'Continue',
    server: HOME.name,
    arrive: () => atGate(new KeyBoard({ setup: null })),
    fill: async (user) => {
      const first = await enter(user, 'Passphrase', GOLDEN.passphrase);
      const again = await enter(user, 'Confirm passphrase', GOLDEN.passphrase);
      await user.click(screen.getByRole('checkbox', { name: /first time/i }));
      return gateFilled('Continue', [
        [first, GOLDEN.passphrase],
        [again, GOLDEN.passphrase],
      ]);
    },
  },
  {
    name: 'the recovery key shown once',
    label: 'Done',
    server: HOME.name,
    arrive: () => atGate(new KeyBoard({ setup: null })),
    fill: async (user) => {
      await enter(user, 'Passphrase', GOLDEN.passphrase);
      await enter(user, 'Confirm passphrase', GOLDEN.passphrase);
      await user.click(screen.getByRole('checkbox', { name: /first time/i }));
      await user.click(screen.getByRole('button', { name: 'Continue' }));
      const key = await screen.findByLabelText('Recovery key');
      await user.click(screen.getByRole('checkbox', { name: /stored the recovery key/i }));
      return {
        button: screen.getByRole('button', { name: 'Done' }),
        stays: () => expect(screen.getByLabelText('Recovery key')).toBe(key),
      };
    },
  },
  {
    name: 'Import at set-up',
    label: 'Import',
    server: HOME.name,
    arrive: () => atGate(new KeyBoard({ setup: null })),
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: /import an account export/i }));
      await user.upload(
        screen.getByLabelText('Account export file'),
        new File(['{}'], 'account.ndjson'),
      );
      const field = await enter(user, 'Passphrase of the export', GOLDEN.passphrase);
      return gateFilled('Import', [[field, GOLDEN.passphrase]]);
    },
  },
  {
    name: 'Forget the key',
    label: 'Forget key',
    server: HOME.name,
    arrive: async () => {
      await writeStoredKeys(HOME.id, await deriveKeys(generateDataKey(), GOLDEN.owner));
      return atGate(new KeyBoard());
    },
    fill: async (user) => {
      const field = await enter(user, 'Type FORGET to confirm', 'FORGET');
      return gateFilled('Forget key', [[field, 'FORGET']]);
    },
  },
  {
    name: 'Pairing',
    label: 'Pair',
    server: HOME.name,
    arrive: () => atGate(new KeyBoard({ signature: true })),
    fill: async (user) => {
      const field = await enter(user, 'Pairing code', PAIR_CODE);
      return gateFilled('Pair', [[field, PAIR_CODE]]);
    },
  },
  {
    name: 'Create account',
    label: 'Create account',
    server: HOME.name,
    arrive: () => {
      stubPasskeys();
      return onSharedBoard(new FakeBoard({ session: 'none', config: CONFIG_ALL }), '/');
    },
    fill: async (user) => {
      await user.click(await screen.findByRole('button', { name: 'Create account' }));
      const form = await screen.findByRole('form', { name: 'Create account' });
      const name = await type(user, form, 'Name', 'alex');
      const token = within(form).getByLabelText(/^Token/);
      await user.type(token, 'good-token');
      return {
        button: buttonIn(form, 'Create account'),
        field: token,
        keys: '{Enter}',
        stays: () => {
          expect(name).toHaveValue('alex');
          expect(token).toHaveValue('good-token');
        },
      };
    },
  },
  {
    name: 'Approve',
    label: 'Approve',
    server: HOME.name,
    arrive: () =>
      onSharedBoard(new FakeBoard({ session: 'valid' }), '/approve?code=ABCD-2345&flow=flow-1'),
    fill: async () => {
      const button = await screen.findByRole('button', { name: 'Approve' });
      await waitFor(() => expect(button).toBeEnabled());
      return {
        button,
        stays: () => expect(screen.getByText('ABCD-2345')).toBeInTheDocument(),
      };
    },
  },
];

const LOCAL_DIALOGS: Readonly<Record<string, string>> = {
  'components/ConfirmDialog.tsx': 'the shared confirmation, with its own case below',
  'components/ShortcutsPanel.tsx': 'sends nothing',
  'components/leave-guard.tsx': 'Discard changes is local',
  'routes/settings/RulesPage.tsx': 'its dialog is Discard changes; Save rules is a row',
  'scope/ScopeMenu.tsx': 'sends nothing',
  'servers-dialog/AddServerDialog.tsx': 'talks to a server not yet listed',
  'servers-dialog/ServersDialog.tsx': 'talks to other servers or to none',
};

const open = (path = '/') => {
  const server = silentServer({ check: world.check, fetch: world.fetch });
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({ path, check: server.check, clock: frozenClock });
  return { ...view, server };
};

const arriveIn = async (row: Row): Promise<Arrived> => {
  if (row.arrive !== undefined) return row.arrive();
  const view = open(row.path);
  return { user: view.user, server: view.server, fetch: world.fetch };
};

const writes = (fetch: FakeBoard['fetch']): number =>
  fetch.mock.calls.filter(([, init]) => (init?.method ?? 'GET') !== 'GET').length;

describe('a button that sends while its server is silent', () => {
  it.each(ROWS)('[web-629] waits in $name and keeps what was typed and picked', async (row) => {
    const { user, server, fetch } = await arriveIn(row);
    const { button, field, keys, stays } = await row.fill(user);
    const line = silentLine(row.label, row.server);
    expect(screen.queryByText(line)).toBeNull();

    await server.fallSilent();

    stays();
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(line);
    if (field !== undefined && keys !== undefined) {
      const before = writes(fetch);
      await user.type(field, keys);
      await advance(100);
      expect(writes(fetch)).toBe(before);
    }

    await server.answerAgain();

    await waitFor(() => expect(screen.queryByText(line)).toBeNull());
    expect(button).toBeEnabled();
  });

  it('[web-629] keeps a machine token that was already shown', async () => {
    await world.seedKeySetup();
    const { user, server } = open('/settings/machines');
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));
    const dialog = await dialogNamed('Add machine');
    await type(user, dialog, 'Name', 'build-1');
    await enter(user, 'Passphrase', PASSPHRASE);
    await user.click(buttonIn(dialog, 'Add machine'));
    const token = await screen.findByText(TOKEN);

    await server.fallSilent();
    expect(screen.getByText(TOKEN)).toBe(token);
    await server.answerAgain();
    await advance(1_000);

    expect(screen.getByText(TOKEN)).toBe(token);
  });

  it('[web-629] imports no file that was chosen after its server fell silent', async () => {
    const { user, server } = open('/settings/account');
    const input = await screen.findByLabelText('Import file');
    await server.fallSilent();

    await user.upload(input, new File(['{}'], 'account.ndjson'));
    await advance(100);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(writes(world.fetch)).toBe(0);
  });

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

  it('[web-629] gives the focus back to Delete in Delete schedule', async () => {
    const { user, server } = open('/automation');
    const { button } = await ROWS.find((row) => row.name === 'Delete schedule')!.fill(user);
    await advance(500);
    act(() => button.focus());

    await server.fallSilent();
    // Chromium drops the focus of a button that turns disabled; the test DOM keeps it.
    act(() => (document.activeElement as HTMLElement).blur());
    await server.answerAgain();

    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveFocus();
  });
});

const SOURCE = join(import.meta.dirname, '..', 'src');
const DIALOG_TAG = /<(?:Modal|FormModal|ConfirmDialog)\b/;

const filesWithDialogs = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return filesWithDialogs(path);
    return path.endsWith('.tsx') && DIALOG_TAG.test(readFileSync(path, 'utf8'))
      ? [relative(SOURCE, path)]
      : [];
  });

describe('the list of dialogs', () => {
  it('[web-629] has a row or a stated reason for every file that draws a dialog', () => {
    const listed = [...ROWS.flatMap((row) => row.covers ?? []), ...Object.keys(LOCAL_DIALOGS)];

    expect([...filesWithDialogs(SOURCE)].sort()).toEqual([...new Set(listed)].sort());
  });
});
