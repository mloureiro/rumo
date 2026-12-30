import {
  answerClientTaskRoute,
  createClientTaskRoute,
  getClientRunDefaultsRoute,
  listClientEpicsRoute,
  listClientMachinesRoute,
  listClientTasksRoute,
  listClientSchedulesRoute,
  replyClientTaskRoute,
  sharedClientAgentsRoute,
} from '@rumo/contract';
import { bindings, open, seal } from '@rumo/sealing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CREATE_TIMEOUT_MS } from '../src/auth/api.js';
import type { RumoBridge } from '../src/bridge/types.js';
import { MORE_OPTIONS_DEFAULTS } from '../src/new-task/new-task-model.js';
import { draftStore, textHash } from '../src/storage/index.js';
import { FROZEN_NOW, OWNER_KEYS, frozenClock, hours, isoAt, minutes } from './board-world.js';
import { json } from './fake-board.js';
import { lockBehindDialogs, toastOf } from './page-helpers.js';
import { renderApp } from './render.js';
import { chooseProject } from './scope.js';
import { media } from './setup.js';
import { advance } from './silent-server.js';
import {
  DIRECTORY_DOCS,
  DIRECTORY_REPO,
  PROJECT_HOME,
  PROJECT_WORK,
  TaskWorld,
} from './task-world.js';

const SCHEDULE = '66666666-6666-4666-8666-666666666666';

class NewTaskWorld extends TaskWorld {
  readonly created: Record<string, unknown>[] = [];
  sharedAgents: { version: number; text: string } | null = null;
  machinesFail = false;
  createAnswer: Response | null = null;
  readonly fates: ('answer-lost' | 'never-arrives' | 'conflict')[] = [];
  createHeld: Promise<void> | null = null;
  listHangs = false;
  epics: { id: string; name: string }[] = [];
  homeDefaults: { model: string | null; effort: 'high' | null } = { model: null, effort: null };
  runDefaultsFail = false;

  private async create(body: Record<string, unknown>): Promise<Response> {
    const fate = this.fates.shift();
    if (fate === 'never-arrives') throw new TypeError('Failed to fetch');
    if (fate === 'conflict') {
      return json(409, { error: { code: 'conflict', message: 'The id is taken.' } });
    }
    const id = String(body.id);
    const first =
      this.tasks.find((task) => task.id === id) ??
      Object.assign(await this.seed({ id, title: 'made' }), { title: String(body.title) });
    await this.createHeld;
    if (fate === 'answer-lost') throw new TypeError('Failed to fetch');
    const task = Object.fromEntries(
      Object.entries(first).filter(
        ([key]) => !['lastNote', 'context', 'proposalSeenAt', 'epicId'].includes(key),
      ),
    );
    return json(200, { task });
  }

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (method === 'POST' && path === createClientTaskRoute.path) {
      this.created.push(body ?? {});
      return this.createAnswer?.clone() ?? this.create(body ?? {});
    }
    if (method === 'GET' && path === getClientRunDefaultsRoute.path) {
      if (this.runDefaultsFail) return json(500, {});
      return json(200, {
        account: { model: null, effort: null },
        projects: [{ projectId: PROJECT_HOME, ...this.homeDefaults }],
      });
    }
    if (this.listHangs && method === 'GET' && path === listClientTasksRoute.path) {
      return new Promise<Response>(() => undefined);
    }
    if (method === 'GET' && path === listClientEpicsRoute.path) {
      const keys = await OWNER_KEYS;
      return json(200, {
        epics: await Promise.all(
          this.epics.map(async ({ id, name }) => ({
            id,
            projectId: '11111111-1111-4111-8111-111111111111',
            name: await seal(keys, bindings.epicName(id), name),
            icon: null,
            closedAt: null,
            createdAt: isoAt(-hours(1)),
            updatedAt: isoAt(-hours(1)),
          })),
        ),
      });
    }
    if (this.machinesFail && method === 'GET' && path === listClientMachinesRoute.path) {
      return json(500, { error: { code: 'unavailable', message: 'down' } });
    }
    if (method === 'GET' && path === sharedClientAgentsRoute.path) {
      if (this.sharedAgents === null) return json(200, { document: null });
      const keys = await OWNER_KEYS;
      return json(200, {
        document: {
          document: await seal(
            keys,
            bindings.sharedAgents(this.sharedAgents.version),
            this.sharedAgents.text,
          ),
          version: this.sharedAgents.version,
          pushedAt: isoAt(-hours(1)),
        },
      });
    }
    if (method === 'GET' && path === listClientSchedulesRoute.path) {
      const keys = await OWNER_KEYS;
      return json(200, {
        schedules: [
          {
            id: SCHEDULE,
            title: await seal(keys, bindings.title({ schedule: SCHEDULE }), 'Nightly build'),
            input: await seal(
              keys,
              bindings.input({ origin: { schedule: SCHEDULE }, creator: 'user' }),
              'build',
            ),
            priority: 'normal',
            model: null,
            effort: null,
            requestedLane: null,
            autoDone: false,
            machine: null,
            projectId: PROJECT_WORK,
            directoryId: null,
            legacyDirectory: null,
            everyMs: 3_600_000,
            cron: null,
            timezone: null,
            after: null,
            maxConcurrent: null,
            anchorAt: isoAt(-hours(5)),
            nextRunAt: isoAt(hours(1)),
            remaining: null,
            until: null,
            paused: false,
            ended: false,
            occurrenceTaskId: null,
            createdAt: isoAt(-hours(5)),
          },
        ],
      });
    }
    return super.answer(method, path, body);
  }
}

let world: NewTaskWorld;

const render = (path = '/') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const openForm = async (user: UserEvent, trigger?: HTMLElement): Promise<HTMLElement> => {
  await user.click(trigger ?? (await screen.findByRole('button', { name: 'New task' })));
  const dialog = await screen.findByRole('dialog', { name: 'New task' });
  await waitFor(() =>
    expect(within(dialog).getByRole('combobox', { name: /^Runs on: / })).toBeEnabled(),
  );
  return dialog;
};

const createButton = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: 'Create task' });

const promptOf = (dialog: HTMLElement) => within(dialog).getByRole('textbox', { name: 'Prompt' });

const titleOf = (dialog: HTMLElement) => within(dialog).getByRole('textbox', { name: /^Title/ });

const chooseWhen = (user: UserEvent, dialog: HTMLElement, label: string) =>
  user.click(within(dialog).getByRole('radio', { name: label }));

const priorityPill = (dialog: HTMLElement) =>
  within(dialog).getByRole('combobox', { name: /^Priority: / });

const pickPriority = async (user: UserEvent, dialog: HTMLElement, label: string): Promise<void> => {
  await user.click(priorityPill(dialog));
  await user.click(await screen.findByRole('option', { name: label }));
};

const runsOnPill = (dialog: HTMLElement) =>
  within(dialog).getByRole('combobox', { name: /^Runs on: / });

const pinTo = async (
  user: UserEvent,
  dialog: HTMLElement,
  path: string | RegExp,
): Promise<void> => {
  await user.click(runsOnPill(dialog));
  await user.click(await screen.findByRole('option', { name: path }));
};

const openMore = (user: UserEvent, dialog: HTMLElement) =>
  user.click(within(dialog).getByRole('button', { name: 'More options' }));

const submitted = async (): Promise<Record<string, unknown>> => {
  await waitFor(() => expect(world.created).toHaveLength(1));
  return world.created[0] ?? {};
};

const storedValues = (): string =>
  [localStorage, sessionStorage]
    .flatMap((area) => Object.keys(area).map((key) => `${key}=${area.getItem(key) ?? ''}`))
    .join('\n');

const draftKeys = (): string[] =>
  Object.keys(localStorage).filter((key) => key.includes(':draft:'));

beforeEach(() => {
  world = new NewTaskWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'schedules', 'transcripts', 'forks'];
  world.projects = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Home' },
    { id: PROJECT_WORK, name: 'Work' },
  ];
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/repo' },
    { id: DIRECTORY_DOCS, path: '/work/docs' },
  ];
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('new task form', () => {
  it.each([1280, 768])(
    '[web-137] the header New task is outlined and expanded while the dialog is open and filled again after, at %i px',
    async (width) => {
      media.width = width;
      const { user } = render();
      const header = await within(await screen.findByRole('banner')).findByRole('button', {
        name: 'New task',
      });
      expect(header).toHaveAttribute('data-variant', 'filled');
      expect(header).toHaveAttribute('aria-expanded', 'false');

      const dialog = await openForm(user, header);

      expect(header).toHaveAttribute('data-variant', 'default');
      expect(header).toHaveAttribute('aria-expanded', 'true');
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull());
      expect(header).toHaveAttribute('data-variant', 'filled');
      expect(header).toHaveAttribute('aria-expanded', 'false');
    },
  );

  const followUpSwitch = { name: 'Follow-ups' } as const;

  it('[web-469] creates the task with the follow-up switch on', async () => {
    world.features.push('follow-up-start');
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');
    await openMore(user, dialog);

    const control = within(dialog).getByRole('switch', followUpSwitch);
    expect(control).toHaveAccessibleDescription(/start without your Start/);
    await user.click(control);
    await user.click(createButton(dialog));

    expect(await submitted()).toMatchObject({ startsFollowUps: true });
  });

  it('[web-469] a repeating task has no follow-up switch and drops the value set before', async () => {
    world.features.push('follow-up-start');
    const { user } = render();
    const dialog = await openForm(user);
    await openMore(user, dialog);
    await user.click(within(dialog).getByRole('switch', followUpSwitch));

    await chooseWhen(user, dialog, 'Repeating');
    expect(within(dialog).queryByRole('switch', followUpSwitch)).toBeNull();
    await chooseWhen(user, dialog, 'Now');
    expect(within(dialog).getByRole('switch', followUpSwitch)).not.toBeChecked();

    await user.click(within(dialog).getByRole('switch', followUpSwitch));
    await chooseWhen(user, dialog, 'Repeating');
    await user.type(promptOf(dialog), 'go');
    await user.click(createButton(dialog));
    expect(await submitted()).not.toHaveProperty('startsFollowUps');
  });

  it('[web-469] without the server feature there is no follow-up switch and a kept value is not sent', async () => {
    world.features.push('follow-up-start');
    const first = render();
    const dialog = await openForm(first.user);
    await first.user.type(promptOf(dialog), 'go');
    await openMore(first.user, dialog);
    await first.user.click(within(dialog).getByRole('switch', followUpSwitch));
    first.unmount();

    world.features = world.features.filter((feature) => feature !== 'follow-up-start');
    const second = render();
    const reopened = await openForm(second.user);
    expect(within(reopened).queryByText(/Starts follow-ups/)).toBeNull();
    await openMore(second.user, reopened);
    expect(within(reopened).queryByRole('switch', followUpSwitch)).toBeNull();
    await second.user.click(createButton(reopened));

    expect(await submitted()).not.toHaveProperty('startsFollowUps');
  });

  const choicesOf = (dialog: HTMLElement, label: 'Model' | 'Effort') =>
    within(within(dialog).getByLabelText(label)).getAllByRole('option');

  const chooseNone = async (user: UserEvent, dialog: HTMLElement) => {
    await within(dialog).findByRole('option', { name: 'Default (Opus)' });
    await user.selectOptions(within(dialog).getByLabelText('Model'), 'Claude Code default');
  };

  it('[web-754] names the default of the chosen project, and drops none where no default resolves', async () => {
    world.features.push('run-defaults');
    world.homeDefaults = { model: 'opus', effort: 'high' };
    const { user } = render();
    const dialog = await openForm(user);
    const model = () => within(dialog).getByLabelText('Model');
    const chooseProjectPill = async (name: string) => {
      await user.click(within(dialog).getByRole('button', { name: /^Project: / }));
      await user.click(await screen.findByRole('menuitem', { name }));
    };
    await openMore(user, dialog);
    await chooseNone(user, dialog);
    expect(choicesOf(dialog, 'Effort')[0]).toHaveTextContent('Default (high)');

    await chooseProjectPill('Work');
    expect(choicesOf(dialog, 'Model')[0]).toHaveTextContent('Claude Code default');
    expect(model()).toHaveValue('');
    await chooseProjectPill('Home');
    expect(choicesOf(dialog, 'Model')[0]).toHaveTextContent('Default (Opus)');
    expect(model()).toHaveValue('');

    await chooseNone(user, dialog);
    await user.type(promptOf(dialog), 'go');
    await user.click(createButton(dialog));

    const sent = await submitted();
    expect(sent.model).toBeNull();
    expect(sent).not.toHaveProperty('effort');
  });

  it('[web-754] never sends none to a server that does not offer the defaults', async () => {
    world.features.push('run-defaults');
    world.homeDefaults = { model: 'opus', effort: null };
    const first = render();
    const dialog = await openForm(first.user);
    await first.user.type(promptOf(dialog), 'go');
    await openMore(first.user, dialog);
    await chooseNone(first.user, dialog);
    first.unmount();

    world.features = world.features.filter((feature) => feature !== 'run-defaults');
    const second = render();
    const reopened = await openForm(second.user);
    await second.user.click(createButton(reopened));

    expect(await submitted()).not.toHaveProperty('model');
  });

  it('[web-757] names no default while the defaults cannot be read, beside a kept none', async () => {
    world.features.push('run-defaults');
    world.homeDefaults = { model: 'opus', effort: null };
    const first = render();
    const dialog = await openForm(first.user);
    await openMore(first.user, dialog);
    await chooseNone(first.user, dialog);
    first.unmount();

    world.runDefaultsFail = true;
    const second = render();
    const reopened = await openForm(second.user);
    const labels = (label: 'Model' | 'Effort') =>
      choicesOf(reopened, label).map((option) => option.textContent);

    expect(within(reopened).getByLabelText('Model')).toHaveDisplayValue('Claude Code default');
    expect(labels('Model')[0]).toBe('Default');
    expect(labels('Model').filter((label) => label === 'Claude Code default')).toHaveLength(1);
    expect(labels('Effort')[0]).toBe('Default');
    expect(labels('Effort')).not.toContain('Claude Code default');
  });

  it('[web-061] sends every field sealed, with the prompt bound to the directory and agent', async () => {
    world.directories = [
      { id: DIRECTORY_REPO, path: '/work/repo' },
      { id: DIRECTORY_DOCS, path: '/work/docs', projectId: PROJECT_WORK },
    ];
    const { user } = render();
    const dialog = await openForm(user);
    const form = within(dialog);

    await user.type(promptOf(dialog), 'Fix the badge');
    await user.type(titleOf(dialog), 'Badge fix');
    await user.click(form.getByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Work' }));
    await user.click(form.getByRole('button', { name: 'Add a task icon' }));
    await user.click(await form.findByRole('button', { name: /🚀/ }));
    await pinTo(user, dialog, '/work/docs');
    await pickPriority(user, dialog, 'High');
    await openMore(user, dialog);
    await user.type(form.getByRole('combobox', { name: 'Labels' }), 'bug{Enter}ui{Enter}');
    await user.selectOptions(form.getByLabelText('Model'), 'Opus');
    await user.selectOptions(form.getByLabelText('Effort'), 'high');
    await user.type(form.getByLabelText('Lane'), 'fast');
    await user.type(form.getByLabelText('Agent'), 'e2e-agent');
    await user.click(form.getByRole('switch', { name: 'Auto-done' }));
    await user.click(createButton(dialog));

    const sent = await submitted();
    const id = String(sent.id);
    const keys = await OWNER_KEYS;
    expect(sent).toMatchObject({
      priority: 'high',
      model: 'opus',
      effort: 'high',
      lane: 'fast',
      autoDone: true,
      projectId: PROJECT_WORK,
      when: 'now',
      place: { machine: 'laptop', directoryId: DIRECTORY_DOCS },
    });
    expect(await open(keys, bindings.title({ task: id }), String(sent.title))).toBe('Badge fix');
    expect(await open(keys, bindings.icon({ task: id }), String(sent.icon))).toBe('🚀');
    expect(await open(keys, bindings.agent({ task: id }), String(sent.agent))).toBe('e2e-agent');
    expect(
      JSON.parse(await open(keys, bindings.labels({ task: id }), String(sent.labels))),
    ).toEqual(['bug', 'ui']);
    const bound = bindings.input({
      origin: { task: id },
      creator: 'user',
      forkOf: null,
      agent: 'e2e-agent',
      directoryId: DIRECTORY_DOCS,
    });
    expect(await open(keys, bound, String(sent.input))).toBe('Fix the badge');
    const unbound = bindings.input({ origin: { task: id }, creator: 'user', agent: 'e2e-agent' });
    await expect(open(keys, unbound, String(sent.input))).rejects.toThrow();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('[web-132] an unreadable create answer is one sentence in the dialog, with the draft kept', async () => {
    world.createAnswer = json(200, { id: 'x' });
    const { user } = render();
    const dialog = await openForm(user);

    await user.type(promptOf(dialog), 'Fix the badge');
    await user.click(createButton(dialog));

    const line = await within(dialog).findByRole('alert');
    expect(line).toHaveTextContent(
      "The server's answer could not be read. The task may have been created. Trying again will not make a second one.",
    );
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(toastOf()).not.toBe(line);
    expect(toastOf()).toHaveTextContent(line.textContent ?? '');
    expect(screen.getByRole('dialog', { name: 'New task' })).toBeInTheDocument();
    expect(promptOf(dialog)).toHaveValue('Fix the badge');

    await user.type(promptOf(dialog), '!');
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('[web-061] the Prompt has focus when the dialog opens, so typing right away lands in it', async () => {
    const { user } = render();
    const dialog = await openForm(user);

    await waitFor(() => expect(promptOf(dialog)).toHaveFocus());
    await user.keyboard('Write now');

    expect(promptOf(dialog)).toHaveValue('Write now');
  });

  it('[web-061] a blank title is taken from the first line of the prompt and Create waits for a prompt', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    expect(createButton(dialog)).toBeDisabled();

    await user.type(promptOf(dialog), 'Tidy the board{Enter}and more');
    await user.click(createButton(dialog));

    const sent = await submitted();
    expect(
      await open(await OWNER_KEYS, bindings.title({ task: String(sent.id) }), String(sent.title)),
    ).toBe('Tidy the board');
    expect(sent).not.toHaveProperty('place');
    expect(sent).not.toHaveProperty('projectId');
  });

  it('[web-061] refuses a lane or agent the server would not accept and opens More options to show it', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');
    await openMore(user, dialog);
    await user.type(within(dialog).getByLabelText('Agent'), 'Not Valid');

    expect(createButton(dialog)).toBeDisabled();
    expect(within(dialog).getByText(/Lowercase letters, digits and dashes/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'More options' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('[web-061] More options shows its summary while closed and opens on a restored non-default value', async () => {
    const first = render();
    const dialog = await openForm(first.user);
    expect(within(dialog).getByText(MORE_OPTIONS_DEFAULTS)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Model')).toBeNull();

    await first.user.type(promptOf(dialog), 'keep');
    await openMore(first.user, dialog);
    await first.user.selectOptions(within(dialog).getByLabelText('Model'), 'Opus');
    await first.user.click(within(dialog).getByRole('button', { name: 'More options' }));
    expect(within(dialog).getByText('Opus')).toBeInTheDocument();
    first.unmount();

    const second = render();
    const reopened = await openForm(second.user);
    expect(within(reopened).getByRole('button', { name: 'More options' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(within(reopened).getByLabelText('Model')).toHaveValue('opus');
  });

  it('[web-062] When offers Now, Backlog, Later and Repeating, and Now and Backlog send their kind', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    expect(
      within(within(dialog).getByRole('radiogroup', { name: 'When' }))
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('value')),
    ).toEqual(['now', 'backlog', 'later', 'repeating']);
    expect(within(dialog).getByRole('radio', { name: 'Now' })).toBeChecked();
    await user.type(promptOf(dialog), 'go');

    expect(within(dialog).getByText('The next free worker starts it.')).toBeInTheDocument();
    await chooseWhen(user, dialog, 'Backlog');
    expect(
      within(dialog).getByText('Parked. No worker takes it until you move it to Todo.'),
    ).toBeInTheDocument();
    await user.click(createButton(dialog));
    expect((await submitted()).when).toBe('backlog');
  });

  it('[web-062] When Now sends now', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');
    await user.click(createButton(dialog));
    expect((await submitted()).when).toBe('now');
  });

  it('[web-668] Later starts at 8:00 tomorrow, ready to create, and leaves no start behind', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');
    await chooseWhen(user, dialog, 'Later');

    const tomorrow = new Date(FROZEN_NOW);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(8, 0, 0, 0);
    const start = within(dialog).getByLabelText<HTMLInputElement>('Start at');
    expect(new Date(start.value).getTime()).toBe(tomorrow.getTime());
    expect(start).not.toBeInvalid();
    expect(createButton(dialog)).toBeEnabled();

    await chooseWhen(user, dialog, 'Repeating');
    expect(within(dialog).getByLabelText('First run (optional)')).toHaveValue('');
    await chooseWhen(user, dialog, 'Later');
    await user.click(createButton(dialog));
    expect((await submitted()).when).toEqual({ at: tomorrow.toISOString() });
  });

  it('[web-062] When Later needs a start time and sends it', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');
    await chooseWhen(user, dialog, 'Later');
    fireEvent.change(within(dialog).getByLabelText('Start at'), { target: { value: '' } });
    expect(createButton(dialog)).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Start at'), {
      target: { value: '2026-12-01T09:30' },
    });
    await user.click(createButton(dialog));
    expect((await submitted()).when).toEqual({ at: new Date('2026-12-01T09:30').toISOString() });
  });

  it('[web-062] Repeating by interval sends every, runs and at most', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    const form = within(dialog);
    await user.type(promptOf(dialog), 'go');
    await chooseWhen(user, dialog, 'Repeating');
    await user.clear(form.getByLabelText('Every'));
    await user.type(form.getByLabelText('Every'), '2');
    await user.type(form.getByLabelText('Runs'), '3');
    await user.type(form.getByLabelText(/^At most/), '2');
    await user.click(createButton(dialog));

    expect((await submitted()).when).toEqual({ every: 7_200_000, times: 3, maxConcurrent: 2 });
  });

  it('[web-062] Repeating by interval refuses less than a minute', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    const form = within(dialog);
    await user.type(promptOf(dialog), 'go');
    await chooseWhen(user, dialog, 'Repeating');
    await user.clear(form.getByLabelText('Every'));
    await user.type(form.getByLabelText('Every'), '0');

    expect(form.getByText(/at least one minute/)).toBeInTheDocument();
    expect(createButton(dialog)).toBeDisabled();
  });

  it('[web-062] Repeating by crons sends the first cron, the others and the timezone', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    const form = within(dialog);
    await user.type(promptOf(dialog), 'go');
    await chooseWhen(user, dialog, 'Repeating');
    await user.selectOptions(form.getByLabelText('Repeat'), 'Cron schedule');
    await user.type(form.getByLabelText('Crons'), '0 9 * * *{Enter}30 17 * * *');
    await user.selectOptions(form.getByLabelText('Timezone'), 'Europe/Lisbon');
    await user.click(createButton(dialog));

    expect((await submitted()).when).toEqual({
      cron: '0 9 * * *',
      timezone: 'Europe/Lisbon',
      moreCrons: ['30 17 * * *'],
    });
  });

  it('[web-062] Repeating after another schedule sends its id and the delay', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    const form = within(dialog);
    await user.type(promptOf(dialog), 'go');
    await chooseWhen(user, dialog, 'Repeating');
    await waitFor(() =>
      expect(within(form.getByLabelText('Repeat')).getAllByRole('option')).toHaveLength(3),
    );
    fireEvent.change(form.getByLabelText('First run (optional)'), {
      target: { value: '2027-01-04T08:00' },
    });
    await user.selectOptions(form.getByLabelText('Repeat'), 'After another schedule');
    expect(form.queryByLabelText('First run (optional)')).not.toBeInTheDocument();
    await user.selectOptions(form.getByLabelText('Repeat'), 'Every interval');
    expect(form.getByLabelText('First run (optional)')).toHaveValue('2027-01-04T08:00');
    await user.selectOptions(form.getByLabelText('Repeat'), 'After another schedule');
    await user.selectOptions(await form.findByLabelText('Run after'), 'Nightly build');
    await user.clear(form.getByLabelText('Delay (minutes)'));
    await user.type(form.getByLabelText('Delay (minutes)'), '5');
    await user.click(createButton(dialog));

    expect((await submitted()).when).toEqual({ after: { scheduleId: SCHEDULE, delayMs: 300_000 } });
  });

  it('[web-084] Runs on pinned sends the machine and directory together; Any machine sends no place', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: Any machine');
    await user.type(promptOf(dialog), 'go');
    await pinTo(user, dialog, '/work/docs');
    expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: laptop /work/docs');

    await pinTo(user, dialog, /^Any machine/);
    await user.click(createButton(dialog));
    expect(await submitted()).not.toHaveProperty('place');
  });

  it('[web-084] changing the project resets Runs on to Any machine', async () => {
    world.directories = [
      { id: DIRECTORY_REPO, path: '/work/docs' },
      { id: DIRECTORY_DOCS, path: '/work/site', projectId: PROJECT_WORK },
    ];
    const { user } = render();
    const dialog = await openForm(user);
    await pinTo(user, dialog, '/work/docs');

    await user.click(within(dialog).getByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Work' }));

    await waitFor(() => expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: Any machine'));
  });

  it('[web-112] Lane and Agent are pickers when the machines and the server report them', async () => {
    world.features = [...world.features, 'shared-agents'];
    world.catalogs = [
      { name: 'laptop', catalog: JSON.stringify({ lanes: [{ name: 'ui', default: true }] }) },
    ];
    world.sharedAgents = {
      version: 1,
      text: JSON.stringify([{ name: 'reviewer', prompt: 'x', description: 'Reads the diff.' }]),
    };
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');
    await openMore(user, dialog);

    await user.click(await within(dialog).findByRole('combobox', { name: 'Lane' }));
    await user.click(await screen.findByRole('option', { name: 'ui' }));
    await user.click(await within(dialog).findByRole('combobox', { name: 'Agent' }));
    await user.click(await screen.findByRole('option', { name: 'reviewer' }));
    expect(within(dialog).getByText('Reads the diff.')).toBeInTheDocument();
    await user.click(createButton(dialog));

    const sent = await submitted();
    expect(sent.lane).toBe('ui');
    expect(
      await open(await OWNER_KEYS, bindings.agent({ task: String(sent.id) }), String(sent.agent)),
    ).toBe('reviewer');
  });

  it('[web-061] Mod+Enter creates the task from any field', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');

    await user.keyboard('{Control>}{Enter}{/Control}');

    expect((await submitted()).when).toBe('now');
  });

  it('[web-061] Command+Enter creates on an Apple platform, which the hint names', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    const { user } = render();
    const dialog = await openForm(user);
    expect(within(dialog).getByText('⌘⏎')).toBeInTheDocument();
    await user.type(promptOf(dialog), 'go');

    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(world.created).toEqual([]);
    await user.keyboard('{Meta>}{Enter}{/Meta}');

    await submitted();
  });

  it('[web-061] a draft from the old dialog opens: Needs me becomes Now and a stale place is Any machine', async () => {
    const first = render();
    const dialog = await openForm(first.user);
    await first.user.type(promptOf(dialog), 'x');
    const [key = ''] = draftKeys();
    first.unmount();
    const stored = JSON.parse(localStorage.getItem(key) ?? '') as Record<string, unknown>;
    localStorage.setItem(
      key,
      JSON.stringify({
        ...stored,
        value: JSON.stringify({
          prompt: 'old draft',
          when: 'needs-me',
          priority: 'urgent',
          directoryId: '99999999-9999-4999-8999-999999999999',
          machine: 'gone',
          unknownKey: 1,
        }),
      }),
    );

    const second = render();
    const reopened = await openForm(second.user);

    expect(promptOf(reopened)).toHaveValue('old draft');
    expect(within(reopened).getByRole('radio', { name: 'Now' })).toBeChecked();
    expect(priorityPill(reopened)).toHaveAccessibleName('Priority: Urgent');
    await waitFor(() => expect(runsOnPill(reopened)).toHaveAccessibleName('Runs on: Any machine'));
    await second.user.click(createButton(reopened));
    const sent = await submitted();
    expect(sent.when).toBe('now');
    expect(sent).not.toHaveProperty('place');
  });

  it('[web-533] the first row draws each name inside its pill and keeps the accessible names', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    const pills = [
      [priorityPill(dialog), 'Priority', 'Priority: Normal'],
      [within(dialog).getByRole('button', { name: /^Project: / }), 'Project', 'Project: Home'],
      [runsOnPill(dialog), 'Runs on', 'Runs on: Any machine'],
    ] as const;

    for (const [element, name, label] of pills) {
      expect(element).toHaveTextContent(new RegExp(`^${name}`));
      expect(element).toHaveAccessibleName(label);
    }
  });

  it('[web-061] from the middle tier up the footer has Cancel, which closes and keeps the draft', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'keep');

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const header = within(screen.getByRole('banner')).getByRole('button', { name: 'New task' });
    expect(promptOf(await openForm(user, header))).toHaveValue('keep');
    expect(world.created).toEqual([]);
  });

  it('[web-061] on a phone the dialog is full screen with Cancel, a sticky Create task and no key hint', async () => {
    media.phone = true;
    const { user } = render();
    const dialog = await openForm(user);

    expect(within(dialog).getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    expect(within(dialog).queryByText('Ctrl')).toBeNull();
    expect(createButton(dialog).closest('.rumo-new-task-foot')).not.toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('[web-084] Escape closes the Runs on list and keeps the dialog', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.click(runsOnPill(dialog));
    await screen.findByRole('listbox', { name: 'Runs on' });

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'Runs on' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });
});

describe('a task sent again', () => {
  const sentIds = (): unknown[] => world.created.map((request) => request.id);
  const closed = () =>
    waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull());
  // An empty board draws a New task button of its own, once its list has loaded.
  const openAgain = async (user: UserEvent) =>
    openForm(user, within(screen.getByRole('banner')).getByRole('button', { name: 'New task' }));
  const lineOf = async (dialog: HTMLElement) =>
    (await within(dialog).findByRole('alert')).textContent;

  const tried = async (prompt: string) => {
    const view = render();
    const dialog = await openForm(view.user);
    await view.user.type(promptOf(dialog), prompt);
    await view.user.click(createButton(dialog));
    return { ...view, dialog };
  };

  const hold = (): (() => void) => {
    let release: () => void = () => undefined;
    world.createHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  };

  const boardReads = (): number =>
    world.requests.filter((request) => request.startsWith(`GET ${listClientTasksRoute.path}`))
      .length;

  const cancel = async (user: UserEvent, dialog: HTMLElement): Promise<void> => {
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await closed();
  };

  const attemptKeys = (): string[] => draftKeys().filter((key) => key.endsWith(':attempt'));

  const OUTDATED =
    'An earlier try already created this task, maybe without your latest changes. Create task again adds a second one.';

  it('[web-670] after a lost answer the second click sends the same id and closes on the first task', async () => {
    world.fates.push('answer-lost');
    const { user, dialog } = await tried('one task');
    expect(await lineOf(dialog)).toBe(
      'The connection to the server was lost. The task may have been created. Trying again will not make a second one.',
    );

    await user.click(createButton(dialog));

    await closed();
    expect(sentIds()).toHaveLength(2);
    expect(new Set(sentIds()).size).toBe(1);
    expect(draftKeys()).toEqual([]);
  });

  it.each(['Cancel and reopen', 'a page reload'])(
    '[web-670] the id survives %s',
    async (between) => {
      world.fates.push('answer-lost');
      let view = await tried('one task');
      await lineOf(view.dialog);
      if (between === 'a page reload') {
        view.unmount();
        const next = render();
        view = { ...next, dialog: await openForm(next.user) };
      } else {
        await cancel(view.user, view.dialog);
        view = { ...view, dialog: await openAgain(view.user) };
      }

      await view.user.click(createButton(view.dialog));

      await closed();
      expect(sentIds()[1]).toBe(sentIds()[0]);
    },
  );

  it('[web-671] a draft changed after a try that made the task says so, and only the next click makes a second', async () => {
    world.fates.push('answer-lost');
    const { user, dialog } = await tried('first words');
    await lineOf(dialog);
    await user.type(promptOf(dialog), ' and more');

    await user.click(createButton(dialog));

    expect(await lineOf(dialog)).toBe(OUTDATED);
    expect(promptOf(dialog)).toHaveValue('first words and more');
    expect(sentIds()[1]).toBe(sentIds()[0]);

    await user.click(createButton(dialog));
    await closed();
    expect(sentIds()[2]).not.toBe(sentIds()[0]);
  });

  it('[web-671] a try the server never got lets the changed draft make the task', async () => {
    world.fates.push('never-arrives');
    const { user, dialog } = await tried('first words');
    await lineOf(dialog);
    await user.type(promptOf(dialog), ' and more');

    await user.click(createButton(dialog));

    await closed();
    expect(sentIds()[1]).toBe(sentIds()[0]);
    expect(draftKeys()).toEqual([]);
  });

  it('[web-671] another column from the button that opens New task counts as a change', async () => {
    await world.seed({ id: 't1', title: 'Asks', status: 'needs-me' });
    world.fates.push('answer-lost');
    const { user } = render();
    let dialog = await openForm(
      user,
      await screen.findByRole('button', { name: 'New task in Backlog' }),
    );
    await user.type(promptOf(dialog), 'parked');
    await user.click(createButton(dialog));
    await lineOf(dialog);
    await cancel(user, dialog);
    dialog = await openForm(user, screen.getByRole('button', { name: 'New task in Todo' }));
    expect(within(dialog).getByRole('radio', { name: 'Now' })).toBeChecked();

    await user.click(createButton(dialog));

    expect(await lineOf(dialog)).toBe(OUTDATED);
    expect(sentIds()[1]).toBe(sentIds()[0]);
  });

  it('[web-671] another project chosen in the header counts as a change', async () => {
    world.directories = [
      { id: DIRECTORY_REPO, path: '/work/repo' },
      { id: DIRECTORY_DOCS, path: '/work/docs', projectId: PROJECT_WORK },
    ];
    world.fates.push('answer-lost');
    const { user, dialog } = await tried('for a project');
    await lineOf(dialog);
    await cancel(user, dialog);
    await chooseProject(user, 'Work');
    const reopened = await openAgain(user);

    await user.click(createButton(reopened));

    expect(await lineOf(reopened)).toBe(OUTDATED);
    expect(sentIds()[1]).toBe(sentIds()[0]);
  });

  it.each(['never-arrives', 'answer-lost'] as const)(
    '[web-671] the default project picked under another header project stays picked when the try %s',
    async (fate) => {
      world.fates.push(fate);
      const { user } = render();
      await chooseProject(user, 'Work');
      const dialog = await openForm(user);
      await user.click(within(dialog).getByRole('button', { name: /^Project: / }));
      await user.click(await screen.findByRole('menuitem', { name: 'Home' }));
      await user.type(promptOf(dialog), 'for home');
      await user.click(createButton(dialog));
      await lineOf(dialog);
      expect(within(dialog).getByRole('button', { name: /^Project: / })).toHaveAccessibleName(
        'Project: Home',
      );

      await user.click(createButton(dialog));

      await closed();
      expect(sentIds()[1]).toBe(sentIds()[0]);
      expect(world.created[1]).not.toHaveProperty('projectId');
    },
  );

  it('[web-671] another epic picked after a try counts as a change', async () => {
    world.features.push('epics', 'epics-without-task');
    world.epics = [{ id: '55555555-5555-4555-8555-555555555551', name: 'Launch' }];
    world.fates.push('answer-lost');
    const { user, dialog } = await tried('with an epic');
    await lineOf(dialog);
    await openMore(user, dialog);
    await user.click(await within(dialog).findByRole('combobox', { name: /^Epic: / }));
    await user.click(await screen.findByRole('option', { name: /Launch/ }));

    await user.click(createButton(dialog));

    expect(await lineOf(dialog)).toBe(OUTDATED);
  });

  it('[web-672] an answer that arrives after Cancel and reopen leaves the shown text with its id', async () => {
    const release = hold();
    const { user, dialog } = await tried('slow one');
    await waitFor(() => expect(world.created).toHaveLength(1));
    await cancel(user, dialog);
    const reopened = await openAgain(user);

    release();
    await waitFor(() => expect(draftKeys()).toEqual([]));
    expect(promptOf(reopened)).toHaveValue('slow one');
    await user.click(createButton(reopened));

    await closed();
    expect(sentIds()[1]).toBe(sentIds()[0]);
  });

  it('[web-672] text changed in the reopened dialog survives the late answer', async () => {
    const release = hold();
    const { user, dialog } = await tried('slow one');
    await waitFor(() => expect(world.created).toHaveLength(1));
    await cancel(user, dialog);
    const reopened = await openAgain(user);
    await user.type(promptOf(reopened), ', changed');
    const reads = boardReads();

    release();
    await waitFor(() => expect(boardReads()).toBeGreaterThan(reads));

    expect(screen.getByRole('dialog', { name: 'New task' })).toBeInTheDocument();
    await cancel(user, reopened);
    const again = await openAgain(user);
    expect(promptOf(again)).toHaveValue('slow one, changed');
    await user.click(createButton(again));
    expect(await lineOf(again)).toBe(OUTDATED);
  });

  it('[web-672] the dialog closes on the answer while the board list never answers', async () => {
    const view = render();
    const dialog = await openForm(view.user);
    await view.user.type(promptOf(dialog), 'go');
    world.listHangs = true;

    await view.user.click(createButton(dialog));

    await closed();
  });

  it('[web-673] with no answer the button is free again after the time limit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    hold();
    const { dialog } = await tried('no answer');
    await waitFor(() => expect(world.created).toHaveLength(1));
    expect(createButton(dialog)).toBeDisabled();

    await advance(CREATE_TIMEOUT_MS);

    expect(await lineOf(dialog)).toBe(
      'The server took too long to answer. The task may have been created. Trying again will not make a second one.',
    );
    expect(createButton(dialog)).toBeEnabled();
    expect(promptOf(dialog)).toHaveValue('no answer');
  });

  it('[web-673] a conflict on a second try says to check the board, and the third takes a new id', async () => {
    world.fates.push('never-arrives', 'conflict');
    const { user, dialog } = await tried('old server');
    await lineOf(dialog);
    await user.click(createButton(dialog));
    await waitFor(async () =>
      expect(await lineOf(dialog)).toBe(
        'The task could not be created. The server refused it in its current state. An earlier try may have created it: check the board.',
      ),
    );

    await user.click(createButton(dialog));

    await closed();
    expect(sentIds()[1]).toBe(sentIds()[0]);
    expect(sentIds()[2]).not.toBe(sentIds()[0]);
  });

  it.each(['a create', 'emptying the form'])(
    '[web-670] after %s the next task has a new id',
    async (between) => {
      if (between === 'emptying the form') world.fates.push('never-arrives');
      let view = await tried('first');
      if (between === 'emptying the form') {
        await lineOf(view.dialog);
        await view.user.clear(promptOf(view.dialog));
        expect(attemptKeys()).toEqual([]);
      } else {
        await closed();
        view = { ...view, dialog: await openAgain(view.user) };
      }

      await view.user.type(promptOf(view.dialog), 'second');
      await view.user.click(createButton(view.dialog));

      await closed();
      expect(sentIds()[1]).not.toBe(sentIds()[0]);
    },
  );
});

describe('last directory', () => {
  const create = async (user: UserEvent): Promise<void> => {
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');
    await pinTo(user, dialog, '/work/docs');
    await user.click(createButton(dialog));
    await submitted();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  it('[web-532] a remembered folder on a refused machine is Any machine and blocks Create with the reason', async () => {
    const first = render();
    await create(first.user);
    first.unmount();
    world.machines = [{ name: 'laptop', clientStatus: 'incompatible', clientVersion: '0.7.4' }];

    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'go');

    await waitFor(() => expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: Any machine'));
    expect(runsOnPill(dialog)).toHaveAccessibleDescription(/no longer accepts CLI 0\.7\.4/);
    expect(createButton(dialog)).toBeDisabled();
  });

  const lastKey = (): string | undefined =>
    Object.keys(localStorage).find((key) => key.includes(':last-directory:'));

  it('[web-063] remembers the machine and directory ids, never the path, and offers them next time', async () => {
    const first = render();
    await create(first.user);

    const key = lastKey();
    expect(key).toBeDefined();
    expect(JSON.parse(localStorage.getItem(key ?? '') ?? '')).toEqual({
      machine: 'laptop',
      directoryId: DIRECTORY_DOCS,
    });
    expect(storedValues()).not.toContain('/work/docs');

    first.unmount();
    world.created.length = 0;
    const second = render();
    const dialog = await openForm(second.user);
    await waitFor(() =>
      expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: laptop /work/docs'),
    );
    expect(storedValues()).not.toContain('/work/docs');
  });

  it('[web-063] does not offer a directory the server no longer lists, and creates with Any machine', async () => {
    const first = render();
    await create(first.user);
    first.unmount();
    world.created.length = 0;

    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo' }];
    const second = render();
    const dialog = await openForm(second.user);
    expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: Any machine');
    await second.user.type(promptOf(dialog), 'go');
    await second.user.click(createButton(dialog));

    expect(await submitted()).not.toHaveProperty('place');
  });

  it('[web-063] does not offer a directory when no listed machine matches the remembered one', async () => {
    const first = render();
    await create(first.user);
    first.unmount();

    world.machines = [{ name: 'desktop', clientStatus: 'current' }];
    const second = render();
    const dialog = await openForm(second.user);
    expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: Any machine');
  });

  describe('when the machines with a folder are away', () => {
    beforeEach(() => {
      world.features.push('machine-presence');
      world.onlineWithinSeconds = 270;
      world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-hours(3)) }];
    });

    it('[web-630] with no machine connected the task can be created and the line says it waits', async () => {
      const { user } = render();
      const dialog = await openForm(user);
      await user.type(promptOf(dialog), 'go');

      expect(
        await within(dialog).findByText(
          'No machine is connected. The task waits in Todo until one is.',
        ),
      ).toBeInTheDocument();
      expect(createButton(dialog)).toBeEnabled();
    });

    it('[web-630] with another machine connected Now is blocked, and Later and a pinned folder are not', async () => {
      world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' }];
      world.machines.push({
        name: 'desktop',
        clientStatus: 'current',
        lastSeenAt: isoAt(-minutes(1)),
      });
      const { user } = render();
      const dialog = await openForm(user);
      await user.type(promptOf(dialog), 'go');

      expect(
        await within(dialog).findByText(/laptop has one and is offline, last seen 3 h ago/),
      ).toBeInTheDocument();
      expect(createButton(dialog)).toBeDisabled();
      expect(createButton(dialog)).toHaveAccessibleDescription(
        'No connected machine has a folder for Home.',
      );

      await chooseWhen(user, dialog, 'Backlog');
      expect(createButton(dialog)).toBeEnabled();
      await chooseWhen(user, dialog, 'Now');
      await pinTo(user, dialog, '/work/repo');
      expect(createButton(dialog)).toBeEnabled();
    });
  });

  it('[web-631] an empty prompt keeps Create task off and says so beside it', async () => {
    const { user } = render();
    const dialog = await openForm(user);

    expect(createButton(dialog)).toHaveAccessibleDescription('Write the prompt.');
    await user.type(promptOf(dialog), 'go');
    expect(createButton(dialog)).toBeEnabled();
    expect(within(dialog).queryByText('Write the prompt.')).toBeNull();
  });

  it('[web-632] typing / in the prompt lists the skills, and Escape closes only the list', async () => {
    world.catalogs = [
      {
        name: 'laptop',
        catalog: JSON.stringify({ skills: [{ name: 'review' }, { name: 'audit' }] }),
      },
    ];
    const { user } = render();
    const dialog = await openForm(user);
    await waitFor(() => expect(world.requests.some((r) => r.includes('catalogs'))).toBe(true));
    await user.type(promptOf(dialog), 'please /re');

    const list = await within(dialog).findByRole('listbox', { name: 'Skills' });
    expect(within(list).getByRole('option')).toHaveTextContent('/reviewlaptop');
    await user.keyboard('{Escape}');
    expect(within(dialog).queryByRole('listbox', { name: 'Skills' })).toBeNull();
    expect(dialog).toBeInTheDocument();

    await user.type(promptOf(dialog), 'v{Enter}');
    expect(promptOf(dialog)).toHaveValue('please /review ');
    expect(world.created).toEqual([]);
  });

  it('[web-633] a press outside closes the dialog and keeps the draft', async () => {
    const { user } = render();
    const header = await within(await screen.findByRole('banner')).findByRole('button', {
      name: 'New task',
    });
    const dialog = await openForm(user, header);
    await user.type(promptOf(dialog), 'keep me');

    await user.click(document.querySelector('.mantine-Modal-overlay') as HTMLElement);

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull());
    expect(promptOf(await openForm(user, header))).toHaveValue('keep me');
  });

  describe('when the project cannot run a task', () => {
    const HOME = '11111111-1111-4111-8111-111111111111';

    it('disables Create task with the no-directory line, and its link closes the dialog on the project page', async () => {
      world.directories = [];
      const { user, router } = render();
      const dialog = await openForm(user);
      await user.type(promptOf(dialog), 'go');

      expect(createButton(dialog)).toBeDisabled();
      expect(createButton(dialog)).toHaveAccessibleDescription('Home has no directory yet.');
      expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: no directory');
      await user.click(within(dialog).getByRole('link', { name: 'Add a directory' }));

      expect(router.state.location.pathname).toBe(`/settings/projects/${HOME}`);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull());
    });

    it('[web-262] disables Create task with no machine at all, and its link closes the dialog on the set-up', async () => {
      world.machines = [];
      const { user, router } = render();
      await user.click(await screen.findByRole('button', { name: 'New task' }));
      const dialog = await screen.findByRole('dialog', { name: 'New task' });
      await user.type(promptOf(dialog), 'go');

      expect(await within(dialog).findByText(/No machine is connected yet\./)).toBeInTheDocument();
      expect(createButton(dialog)).toBeDisabled();
      await user.click(within(dialog).getByRole('link', { name: 'Add a machine' }));

      expect(router.state.location.pathname).toBe('/setup');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull());
    });

    it('keeps the typed prompt as a draft after following the link', async () => {
      world.directories = [];
      const { user } = render();
      const dialog = await openForm(user);
      await user.type(promptOf(dialog), 'keep me');
      await user.click(within(dialog).getByRole('link', { name: 'Add a directory' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull());

      await user.click(await screen.findByRole('button', { name: 'New task' }));

      expect(await screen.findByRole('textbox', { name: 'Prompt' })).toHaveValue('keep me');
    });

    describe('on a server that picks the folder at claim', () => {
      beforeEach(() => {
        world.features = [...world.features, 'project-directories'];
        world.directories = [
          { id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' },
          { id: DIRECTORY_DOCS, path: '/work/docs', machine: 'laptop' },
        ];
      });

      it('blocks Any machine until a directory is picked', async () => {
        const { user } = render();
        const dialog = await openForm(user);
        await user.type(promptOf(dialog), 'go');

        await waitFor(() =>
          expect(
            within(dialog).getByText(
              'No machine can pick a folder for Any machine yet. Pick a directory for this task.',
            ),
          ).toBeInTheDocument(),
        );
        expect(createButton(dialog)).toBeDisabled();

        await pinTo(user, dialog, '/work/docs');

        await waitFor(() => expect(createButton(dialog)).toBeEnabled());
      });

      it('allows Any machine when a directory was used', async () => {
        world.directories = [
          {
            id: DIRECTORY_REPO,
            path: '/work/repo',
            machine: 'laptop',
            lastUsedAt: isoAt(-hours(2)),
          },
          { id: DIRECTORY_DOCS, path: '/work/docs', machine: 'laptop' },
        ];
        const { user } = render();
        const dialog = await openForm(user);
        await user.type(promptOf(dialog), 'go');

        await waitFor(() => expect(world.directoryQueries.length).toBeGreaterThan(0));
        await waitFor(() => expect(createButton(dialog)).toBeEnabled());
      });
    });
  });

  it('[web-063] Any machine chosen on purpose is not overridden by the remembered place', async () => {
    const first = render();
    await create(first.user);
    first.unmount();
    world.created.length = 0;

    const second = render();
    const dialog = await openForm(second.user);
    await waitFor(() =>
      expect(runsOnPill(dialog)).toHaveAccessibleName('Runs on: laptop /work/docs'),
    );
    await pinTo(second.user, dialog, /^Any machine/);
    await second.user.type(promptOf(dialog), 'go');
    await second.user.click(createButton(dialog));

    expect(await submitted()).not.toHaveProperty('place');
  });

  it('[web-063] keeps a pinned draft when the machine list cannot be loaded, and sends no place', async () => {
    const first = render();
    const firstDialog = await openForm(first.user);
    await pinTo(first.user, firstDialog, '/work/docs');
    await first.user.type(promptOf(firstDialog), 'go');
    await waitFor(() => expect(draftKeys()).toHaveLength(1));
    const [key = ''] = draftKeys();
    const pinned = localStorage.getItem(key);
    expect(pinned).toContain(DIRECTORY_DOCS);
    first.unmount();

    world.machinesFail = true;
    const second = render();
    await second.user.click(await screen.findByRole('button', { name: 'New task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    await screen.findByText(/Machines could not be loaded/);
    expect(promptOf(dialog)).toHaveValue('go');
    expect(localStorage.getItem(key)).toBe(pinned);
    await second.user.click(createButton(dialog));

    expect(await submitted()).not.toHaveProperty('place');
  });

  it('[web-063] Lock clears the remembered directory', async () => {
    const { user } = render();
    await create(user);
    expect(lastKey()).toBeDefined();

    await lockBehindDialogs();
    await waitFor(() => expect(lastKey()).toBeUndefined());
  });
});

describe('new task from the client app', () => {
  const fireNewTask = (): void => {
    act(() => {
      window.dispatchEvent(new CustomEvent('rumo:new-task'));
    });
  };

  afterEach(() => {
    delete window.rumoBridge;
  });

  it('opens the dialog when the client app asks for it', async () => {
    window.rumoBridge = { kind: 'client-app' } as RumoBridge;
    render();
    await screen.findByRole('button', { name: 'New task' });

    fireNewTask();

    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it('does nothing while locked', async () => {
    window.rumoBridge = { kind: 'client-app' } as RumoBridge;
    vi.stubGlobal('fetch', world.fetch);
    renderApp({
      check: world.check,
      clock: frozenClock,
      inspectKeys: async () => ({ status: 'locked', owner: 'owner', keyId: 'a'.repeat(16) }),
    });
    await screen.findByLabelText('Passphrase');

    fireNewTask();

    expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull();
  });

  it('does nothing without the client app bridge', async () => {
    render();
    await screen.findByRole('button', { name: 'New task' });

    fireNewTask();

    expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull();
  });
});

describe('drafts', () => {
  const ID = 't1';
  const QUESTIONS = [
    {
      header: 'Colour',
      question: 'Which colour should the badge use?',
      multiSelect: false,
      options: [
        { label: 'Crimson', description: 'A warm colour' },
        { label: 'Azure', description: 'A cool colour' },
      ],
    },
  ];

  const openTask = () => render(`/tasks/${ID}`);
  const replyBox = async () =>
    within(await screen.findByRole('region', { name: 'Task actions' })).findByRole('textbox', {
      name: 'Reply',
    });

  it('[web-064] unsent new task text survives leaving the dialog, a reload and Settings', async () => {
    const first = render();
    const dialog = await openForm(first.user);
    await first.user.type(
      within(dialog).getByRole('textbox', { name: 'Prompt' }),
      'half a thought',
    );
    await first.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    first.unmount();

    const second = render();
    const reopened = await openForm(second.user);
    expect(within(reopened).getByRole('textbox', { name: 'Prompt' })).toHaveValue('half a thought');
  });

  it('[web-064] unsent reply text survives a reload, keyed by server, user and key id', async () => {
    await world.seed({ id: ID, title: 'Needs a reply', status: 'needs-me' });
    const first = openTask();
    await first.user.type(await replyBox(), 'my unsent reply');
    first.unmount();

    const keys = await OWNER_KEYS;
    const [key] = draftKeys();
    expect(draftKeys()).toHaveLength(1);
    expect(key).toMatch(/^ab:[^:]+:draft:/);
    expect(key).toContain(keys.owner);
    expect(key).toContain(keys.keyId);
    expect(key).toContain(`reply:${ID}`);

    const second = openTask();
    expect(await replyBox()).toHaveValue('my unsent reply');
    second.unmount();
  });

  it('[web-064] a draft of another key id or server is not offered', async () => {
    await world.seed({ id: ID, title: 'Needs a reply', status: 'needs-me' });
    const first = openTask();
    await first.user.type(await replyBox(), 'mine');
    first.unmount();

    const [key = ''] = draftKeys();
    const value = localStorage.getItem(key) ?? '';
    localStorage.removeItem(key);
    localStorage.setItem(key.replace((await OWNER_KEYS).keyId, '0123456789abcdef'), value);
    localStorage.setItem(key.replace(/^ab:[^:]+:/, 'ab:other-server:'), value);

    openTask();
    expect(await replyBox()).toHaveValue('');
  });

  it('[web-064] a reply draft clears on send and the box is empty afterwards', async () => {
    await world.seed({ id: ID, title: 'Needs a reply', status: 'needs-me' });
    const { user } = openTask();
    await user.type(await replyBox(), 'sent text');
    expect(draftKeys()).toHaveLength(1);

    await user.click(
      within(screen.getByRole('region', { name: 'Task actions' })).getByRole('button', {
        name: 'Send & continue',
      }),
    );
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    await waitFor(() => expect(draftKeys()).toEqual([]));
  });

  it('[web-064] Lock clears every draft', async () => {
    await world.seed({ id: ID, title: 'Needs a reply', status: 'needs-me' });
    world.fates.push('never-arrives');
    const first = render();
    const dialog = await openForm(first.user);
    await first.user.type(promptOf(dialog), 'never sent');
    await first.user.click(createButton(dialog));
    await within(dialog).findByRole('alert');
    first.unmount();
    const { user } = openTask();
    await user.type(await replyBox(), 'to be locked away');
    expect(draftKeys()).toContainEqual(expect.stringMatching(/:new:attempt$/));

    await lockBehindDialogs();
    await waitFor(() => expect(draftKeys()).toEqual([]));
    expect(storedValues()).not.toContain('to be locked away');
  });

  const seedQuestion = async () => {
    await world.seed({
      id: ID,
      title: 'Asking',
      status: 'running',
      overrides: { openQuestion: true },
    });
    await world.seedNotes(ID, [
      { id: 'q1', author: 'agent', kind: 'question', body: 'Questions', questions: QUESTIONS },
    ]);
  };

  const otherField = async () =>
    within(await screen.findByRole('group', { name: 'Question' })).findByRole('textbox', {
      name: 'Other',
    });

  it('[web-064] a question Other and note survive a reload and clear on submit', async () => {
    await seedQuestion();
    const first = openTask();
    await first.user.type(await otherField(), 'something teal');
    await first.user.type(await replyBox(), 'a side note');
    first.unmount();

    const second = openTask();
    expect(await otherField()).toHaveValue('something teal');
    expect(await replyBox()).toHaveValue('a side note');

    await second.user.click(screen.getByRole('button', { name: 'Submit answer' }));
    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    await waitFor(() => expect(draftKeys()).toEqual([]));
  });

  it('[web-065] the New task form survives a reload as a volatile draft and sends nothing', async () => {
    const first = render();
    const dialog = await openForm(first.user);
    const form = within(dialog);
    await first.user.type(promptOf(dialog), 'keep me');
    await first.user.type(titleOf(dialog), 'Kept title');
    await pickPriority(first.user, dialog, 'Urgent');
    await chooseWhen(first.user, dialog, 'Backlog');
    await openMore(first.user, dialog);
    await first.user.type(
      form.getByRole('combobox', { name: 'Labels' }),
      'later{Enter}soon{Enter}',
    );
    first.unmount();

    const second = render();
    const reopened = within(await openForm(second.user));
    expect(reopened.getByRole('textbox', { name: 'Prompt' })).toHaveValue('keep me');
    expect(reopened.getByRole('textbox', { name: /^Title/ })).toHaveValue('Kept title');
    expect(reopened.getByRole('combobox', { name: /^Priority: / })).toHaveAccessibleName(
      'Priority: Urgent',
    );
    expect(reopened.getByRole('radio', { name: 'Backlog' })).toBeChecked();
    expect(reopened.getByText('later')).toBeInTheDocument();
    expect(reopened.getByText('soon')).toBeInTheDocument();
    expect(world.created).toEqual([]);
  });

  it('[web-065] an opener preset stores no draft while nothing is written, so a plain open shows Now', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    await user.click(await screen.findByRole('button', { name: 'New backlog task' }));
    let dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByRole('radio', { name: 'Backlog' })).toBeChecked();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(draftKeys()).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByRole('radio', { name: 'Now' })).toBeChecked();
  });

  it('[web-065] an opener preset reaches the draft once a prompt is written', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    await user.click(await screen.findByRole('button', { name: 'New backlog task' }));
    let dialog = await screen.findByRole('dialog', { name: 'New task' });
    await user.type(promptOf(dialog), 'parked idea');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'New task' }));
    dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByRole('radio', { name: 'Backlog' })).toBeChecked();
    expect(promptOf(dialog)).toHaveValue('parked idea');
  });

  it('[web-065] a sent form leaves no draft behind', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'one shot');
    expect(draftKeys()).toHaveLength(1);
    await user.click(createButton(dialog));
    await submitted();
    await waitFor(() => expect(draftKeys()).toEqual([]));
  });

  it('[web-066] storage holds what was typed and a hash, never the decrypted title, prompt or question', async () => {
    await seedQuestion();
    await world.seed({
      id: 't2',
      title: 'Secret decrypted title',
      status: 'needs-me',
      prompt: 'Secret decrypted prompt',
    });

    const asking = openTask();
    await asking.user.type(await otherField(), 'typed other');
    const stored = storedValues();
    asking.unmount();

    expect(stored).toContain('typed other');
    for (const secret of [
      'Which colour should the badge use?',
      'Crimson',
      'Azure',
      'A warm colour',
      'Asking',
    ]) {
      expect(stored).not.toContain(secret);
    }
    const [key = ''] = draftKeys();
    const entry = JSON.parse(localStorage.getItem(key) ?? '') as { base?: string };
    expect(entry.base).toMatch(/^[0-9a-f]{8}$/);

    const replying = render('/tasks/t2');
    await replying.user.type(await replyBox(), 'typed reply');
    expect(storedValues()).toContain('typed reply');
    expect(storedValues()).not.toContain('Secret decrypted');
    expect(sessionStorage.length).toBe(0);
  });

  it('[web-066] a New task draft holds only the typed fields', async () => {
    const { user } = render();
    const dialog = await openForm(user);
    await user.type(promptOf(dialog), 'typed prompt');
    await pinTo(user, dialog, '/work/repo');

    const stored = storedValues();
    expect(stored).toContain('typed prompt');
    expect(stored).not.toContain('/work/repo');
    expect(stored).not.toContain('Home');
    expect(stored).not.toContain('Work');
  });
});

describe('draft store', () => {
  const scope = { serverId: 'srv-1', owner: 'owner-1', keyId: '0123456789abcdef' };

  it('[web-066] keeps the typed value and a hash of the base, never the base text', () => {
    const store = draftStore(scope);
    store.write('title:t1', 'edited', 'the current decrypted title');

    const raw = Object.entries(localStorage)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');
    expect(raw).toContain('edited');
    expect(raw).toContain(textHash('the current decrypted title'));
    expect(raw).not.toContain('the current decrypted title');
    expect(store.read('title:t1', 'the current decrypted title')).toBe('edited');
  });

  it('[web-066] drops a draft when the text it was based on changed', () => {
    const store = draftStore(scope);
    store.write('prompt:t1', 'edited', 'old text');

    expect(store.read('prompt:t1', 'new text')).toBeNull();
    expect(store.read('prompt:t1', 'old text')).toBeNull();
  });

  it('[web-064] an emptied draft is removed and a draft is keyed by server, user and key id', () => {
    const store = draftStore(scope);
    store.write('new', 'typed');
    expect(Object.keys(localStorage)).toEqual([`ab:srv-1:draft:owner-1:${scope.keyId}:new`]);
    store.write('new', '');
    expect(localStorage.length).toBe(0);
  });
});
