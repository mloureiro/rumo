import {
  answerClientTaskRoute,
  applyPolishClientTaskRoute,
  dismissQuestionClientTaskRoute,
  doneClientTaskRoute,
  editClientTaskRoute,
  forkClientTaskRoute,
  getClientTaskRoute,
  replyClientTaskRoute,
  rerunClientTaskRoute,
  sendClientTaskRoute,
  setClosedClientTaskRoute,
  setNotBeforeClientTaskRoute,
  stopClientTaskRoute,
  takeBackClientTaskRoute,
  wakeNowClientTaskRoute,
  type TaskStatus,
  type UiTaskListItem,
} from '@rumo/contract';
import { bindings, open, seal } from '@rumo/sealing';
import { notifyManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CREATE_TIMEOUT_MS } from '../src/auth/api.js';
import { advance } from './silent-server.js';

import { SAVED_MS } from '../src/components/save-marks.js';
import { OWNER_KEYS, frozenClock, isoAt, minutes } from './board-world.js';
import { renderApp } from './render.js';
import { toastOf } from './page-helpers.js';
import { media } from './setup.js';
import { chooseTaskMenuItem, taskMenuItems } from './task-menu.js';
import { DIRECTORY_REPO, SESSION, TaskWorld } from './task-world.js';

const ID = 't1';

let world: TaskWorld;

const openTask = (id = ID) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: `/tasks/${id}`, check: world.check, clock: frozenClock });
};

const panel = () => screen.findByRole('region', { name: 'Task actions' });
const errorLine = () => document.querySelector('.rumo-task-error-sentence');
const replyBox = async () => within(await panel()).findByRole('textbox', { name: 'Reply' });
const labelOf = (button: HTMLElement): string =>
  [...button.querySelectorAll('kbd')].reduce(
    (label, key) => label.replace(key.textContent ?? '', ''),
    button.textContent ?? '',
  );
const filledNames = async () =>
  within(await panel())
    .getAllByRole('button')
    .filter((button) => button.getAttribute('data-variant') === 'filled')
    .map(labelOf);
const panelButton = async (name: string) => within(await panel()).findByRole('button', { name });
const panelButtonNames = async () =>
  within(await panel())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? labelOf(button));
const stubPlatform = (platform: string) =>
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);

const noteText = async (
  taskId: string,
  sealedNote: unknown,
  kind: 'comment' | 'answer' | 'event' = 'comment',
) => {
  const note = sealedNote as { body: string; preview: string };
  const keys = await OWNER_KEYS;
  const binding = (field: 'note.body' | 'note.preview') =>
    bindings.note({ field, taskId, author: 'user', kind });
  return {
    body: await open(keys, binding('note.body'), note.body),
    preview: await open(keys, binding('note.preview'), note.preview),
  };
};

const COLOUR = {
  header: 'Colour',
  question: 'Which colour should the badge use?',
  multiSelect: false,
  options: [
    { label: 'Red', description: 'A warm colour' },
    { label: 'Blue', description: 'A cool colour', recommended: true },
    { label: 'Green', description: 'A natural colour' },
  ],
};

const SCOPE = {
  header: 'Scope',
  question: 'How far should the change reach?',
  multiSelect: false,
  options: [
    { label: 'Narrow', description: 'Only the badge' },
    { label: 'Wide', description: 'Every badge' },
  ],
};

async function seedQuestion(questions: readonly unknown[] = [COLOUR]): Promise<UiTaskListItem> {
  const task = await world.seed({
    id: ID,
    title: 'Asking',
    status: 'running',
    overrides: { openQuestion: true },
  });
  await world.seedNotes(ID, [
    { id: 'q1', author: 'agent', kind: 'question', body: 'Questions', questions },
  ]);
  return task;
}

beforeEach(() => {
  world = new TaskWorld({ session: 'not-required' });
  world.features = [
    'projects',
    'directories',
    'transcripts',
    'forks',
    'link-rules',
    'apply-polish',
  ];
});

afterEach(() => {
  notifyManager.setScheduler((callback) => setTimeout(callback, 0));
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, 'visualViewport');
});

describe('edit prompt', () => {
  const hidden: readonly (readonly [string, TaskStatus, Partial<UiTaskListItem>])[] = [
    ['an agent task', 'backlog', { createdBy: 'agent' }],
    ['a claimed task', 'todo', { started: true }],
    ['a running task', 'running', {}],
    ['a Needs me task', 'needs-me', {}],
    ['a closed task', 'backlog', { closed: true }],
  ];

  for (const [label, status, overrides] of hidden) {
    it(`[web-042] offers no Edit prompt on ${label}`, async () => {
      await world.seed({ id: ID, title: 'Plain', status, overrides });
      const { user } = openTask();
      await screen.findByRole('heading', { name: 'Plain' });

      expect(await taskMenuItems(user)).not.toContain('Edit prompt');
    });
  }

  for (const status of ['todo', 'backlog'] as const) {
    it(`[web-042] offers Edit prompt on the user's own never-claimed ${status} task`, async () => {
      await world.seed({ id: ID, title: 'Mine', status });
      const { user } = openTask();

      await screen.findByRole('heading', { name: 'Mine' });
      expect(await taskMenuItems(user)).toContain('Edit prompt');
    });
  }

  it('[web-042] saving seals the new title and prompt and keeps the old text as a note', async () => {
    await world.seed({ id: ID, title: 'Old title', status: 'backlog', prompt: 'Old prompt text' });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Edit prompt');
    const dialog = await screen.findByRole('dialog', { name: 'Edit prompt' });
    const title = within(dialog).getByRole('textbox', { name: 'Title' });
    const prompt = within(dialog).getByRole('textbox', { name: 'Prompt' });
    expect(prompt).toHaveValue('Old prompt text');
    await user.clear(title);
    await user.type(title, 'New title');
    await user.clear(prompt);
    await user.type(prompt, 'New prompt text');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(world.commandsTo(editClientTaskRoute)).toHaveLength(1));
    const sent = world.commandsTo(editClientTaskRoute)[0] ?? {};
    const keys = await OWNER_KEYS;
    expect(sent.id).toBe(ID);
    expect(await open(keys, bindings.title({ task: ID }), String(sent.title))).toBe('New title');
    expect(
      await open(
        keys,
        bindings.input({ origin: { task: ID }, creator: 'user' }),
        String(sent.input),
      ),
    ).toBe('New prompt text');
    const previous = await noteText(ID, sent.previous, 'event');
    expect(previous.body).toContain('Old prompt text');
    expect(previous.body).toContain('Old title');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('[web-042] binds the re-sealed prompt to the task directory', async () => {
    await world.seed({
      id: ID,
      title: 'Placed',
      status: 'todo',
      overrides: { directoryId: DIRECTORY_REPO, machine: 'laptop' },
    });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Edit prompt');
    const dialog = await screen.findByRole('dialog', { name: 'Edit prompt' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Prompt' }), ' more');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(world.commandsTo(editClientTaskRoute)).toHaveLength(1));
    const sent = world.commandsTo(editClientTaskRoute)[0] ?? {};
    await expect(
      open(
        await OWNER_KEYS,
        bindings.input({
          origin: { task: ID },
          creator: 'user',
          directoryId: DIRECTORY_REPO,
        }),
        String(sent.input),
      ),
    ).resolves.toBe('Placed more');
  });
});

describe('fork', () => {
  it('[web-043] a task with a session offers Fork and sends a sealed follow-up', async () => {
    await world.seed({
      id: ID,
      title: 'Parent',
      status: 'done',
      overrides: { sessionId: SESSION, directoryId: DIRECTORY_REPO, machine: 'laptop' },
    });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Fork');
    const dialog = await screen.findByRole('dialog', { name: 'Fork' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Instructions' }), 'Second pass');
    await user.type(within(dialog).getByRole('textbox', { name: 'Title' }), 'Follow-up title');
    await user.click(within(dialog).getByRole('button', { name: 'Fork' }));

    await waitFor(() => expect(world.commandsTo(forkClientTaskRoute)).toHaveLength(1));
    const sent = world.commandsTo(forkClientTaskRoute)[0] ?? {};
    const forkId = String(sent.id);
    const keys = await OWNER_KEYS;
    expect(sent.parentId).toBe(ID);
    expect(sent.directoryId).toBe(DIRECTORY_REPO);
    expect(await open(keys, bindings.title({ task: forkId }), String(sent.title))).toBe(
      'Follow-up title',
    );
    expect(
      await open(
        keys,
        bindings.input({
          origin: { task: forkId },
          creator: 'user',
          forkOf: ID,
          directoryId: DIRECTORY_REPO,
        }),
        String(sent.input),
      ),
    ).toBe('Second pass');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('[web-230] a refused Fork keeps the dialog open with the reason beside Fork', async () => {
    await world.seed({
      id: ID,
      title: 'Parent',
      status: 'done',
      overrides: { sessionId: SESSION, directoryId: DIRECTORY_REPO, machine: 'laptop' },
    });
    world.failCommand = forkClientTaskRoute.path;
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Fork');
    const dialog = await screen.findByRole('dialog', { name: 'Fork' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Instructions' }), 'Second pass');
    await user.type(within(dialog).getByRole('textbox', { name: 'Title' }), 'Follow-up title');
    await user.click(within(dialog).getByRole('button', { name: 'Fork' }));

    const line = await within(dialog).findByRole('alert');
    expect(line).toHaveTextContent(
      'The fork could not be created. The server refused it in its current state.',
    );
    expect(toastOf()).toHaveTextContent(
      'The fork could not be created. The server refused it in its current state.',
    );
    expect(within(dialog).getByRole('button', { name: 'Fork' })).toHaveFocus();
    expect(screen.getByRole('dialog', { name: 'Fork' })).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Instructions' })).toHaveValue(
      'Second pass',
    );
  });

  const forkable = async () => {
    await world.seed({
      id: ID,
      title: 'Parent',
      status: 'done',
      overrides: { sessionId: SESSION, directoryId: DIRECTORY_REPO, machine: 'laptop' },
    });
    const view = openTask();
    await chooseTaskMenuItem(view.user, 'Fork');
    const dialog = await screen.findByRole('dialog', { name: 'Fork' });
    await view.user.type(
      within(dialog).getByRole('textbox', { name: 'Instructions' }),
      'Second pass',
    );
    await view.user.type(within(dialog).getByRole('textbox', { name: 'Title' }), 'Follow-up');
    await view.user.click(within(dialog).getByRole('button', { name: 'Fork' }));
    return { ...view, dialog };
  };

  const forkIds = () => world.commandsTo(forkClientTaskRoute).map((body) => body.id);

  const forkClosed = () =>
    waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  it.each([
    ['answer-lost', 'The connection to the server was lost.'],
    ['never-answers', 'The server took too long to answer.'],
  ] as const)(
    '[web-677] a fork with %s is sent again with the same id, also after reopening, and the form closes',
    async (fate, reason) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      world.answerFates.set(forkClientTaskRoute.path, fate);
      const { user, dialog } = await forkable();
      await waitFor(() => expect(forkIds()).toHaveLength(1));
      if (fate === 'never-answers') await advance(CREATE_TIMEOUT_MS);
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        `${reason} The fork may have been created. Trying again will not make a second one.`,
      );
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await forkClosed();
      await chooseTaskMenuItem(user, 'Fork');
      const reopened = await screen.findByRole('dialog', { name: 'Fork' });

      await user.click(within(reopened).getByRole('button', { name: 'Fork' }));

      await forkClosed();
      expect(forkIds()[1]).toBe(forkIds()[0]);
    },
  );

  it('[web-678] instructions changed after a try that made the fork say so, and the next Fork has a new id', async () => {
    world.answerFates.set(forkClientTaskRoute.path, 'answer-lost');
    const { user, dialog } = await forkable();
    await within(dialog).findByRole('alert');
    const instructions = within(dialog).getByRole('textbox', { name: 'Instructions' });
    await user.type(instructions, ' and more');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Fork' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'An earlier try already created this fork, maybe without your latest changes. Fork again adds a second one.',
    );
    expect(instructions).toHaveValue('Second pass and more');
    expect(forkIds()[1]).toBe(forkIds()[0]);

    await user.click(within(dialog).getByRole('button', { name: 'Fork' }));

    await forkClosed();
    expect(forkIds()[2]).not.toBe(forkIds()[0]);
  });

  it('[web-043] a task without a session or a server without forks offers no Fork', async () => {
    await world.seed({ id: ID, title: 'Fresh', status: 'done' });
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Fresh' });
    expect(await taskMenuItems(user)).not.toContain('Fork');
  });

  it('[web-043] a server without the forks feature offers no Fork', async () => {
    world.features = [];
    await world.seed({
      id: ID,
      title: 'Has session',
      status: 'done',
      overrides: { sessionId: SESSION },
    });
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Has session' });
    expect(await taskMenuItems(user)).not.toContain('Fork');
  });
});

describe('prompt dialog buttons', () => {
  it('[web-314] Fork and Save carry an icon and keep their name', async () => {
    await world.seed({
      id: ID,
      title: 'Parent',
      status: 'backlog',
      overrides: { sessionId: SESSION, directoryId: DIRECTORY_REPO, machine: 'laptop' },
    });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Fork');
    const fork = await screen.findByRole('dialog', { name: 'Fork' });
    expect(within(fork).getByRole('button', { name: 'Fork' }).querySelector('svg')).not.toBeNull();
    await user.click(within(fork).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await chooseTaskMenuItem(user, 'Edit prompt');
    const edit = await screen.findByRole('dialog', { name: 'Edit prompt' });
    expect(within(edit).getByRole('button', { name: 'Save' }).querySelector('svg')).not.toBeNull();
  });

  it('[web-314] Apply prompt carries an icon and Cancel is plain text', async () => {
    await world.seed({ id: 'parent-1', title: 'Rough', status: 'backlog', prompt: 'rough' });
    await world.seed({
      id: ID,
      title: 'Polish: Rough',
      status: 'needs-me',
      overrides: { parentId: 'parent-1' },
    });
    world.parentOf.set(ID, 'parent-1');
    await world.seedNotes(ID, [
      {
        id: 'p1',
        author: 'agent',
        kind: 'polish',
        body: JSON.stringify({ target: 'parent-1', title: 'Sharper', prompt: 'Clearer' }),
      },
    ]);
    const { user } = openTask();
    await user.click(await screen.findByRole('button', { name: 'Apply polished prompt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Apply the polished prompt?' });

    const apply = within(dialog).getByRole('button', { name: 'Apply prompt' });
    expect(apply.querySelector('svg')).not.toBeNull();
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(cancel.querySelector('svg')).toBeNull();
    expect(cancel).toHaveAttribute('data-variant', 'subtle');
  });
});

describe('polish', () => {
  const PARENT = 'parent-1';
  const rewrite = (target = PARENT) =>
    JSON.stringify({ target, title: 'Sharper title', prompt: 'A **clearer** prompt' });

  async function seedPolish(
    parentStatus: TaskStatus = 'backlog',
    target = PARENT,
    parentOverrides: Partial<UiTaskListItem> = {},
  ) {
    await world.seed({
      id: PARENT,
      title: 'Rough title',
      status: parentStatus,
      prompt: 'rough notes',
      overrides: parentOverrides,
    });
    await world.seed({
      id: ID,
      title: 'Polish: Rough title',
      status: 'needs-me',
      overrides: { parentId: PARENT },
    });
    world.parentOf.set(ID, PARENT);
    await world.seedNotes(ID, [
      { id: 'p1', author: 'agent', kind: 'polish', body: rewrite(target) },
    ]);
  }

  it('[web-046] applying a polish note asks first and then replaces the parent title and prompt', async () => {
    await seedPolish();
    const { user } = openTask();
    const apply = await screen.findByRole('button', { name: 'Apply polished prompt' });
    expect(apply).toHaveAttribute('data-variant', 'default');
    const note = screen.getByRole('article', { name: 'Agent note' });
    expect(within(note).getByText('Version')).toBeInTheDocument();
    expect(
      within(note).getByText('A clearer title and prompt for the parent task.'),
    ).toBeInTheDocument();
    await user.click(apply);
    const dialog = await screen.findByRole('dialog', { name: 'Apply the polished prompt?' });
    expect(within(dialog).getByText('Sharper title')).toBeInTheDocument();
    expect(world.commandsTo(applyPolishClientTaskRoute)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Apply prompt' }));

    await waitFor(() => expect(world.commandsTo(applyPolishClientTaskRoute)).toHaveLength(1));
    const sent = world.commandsTo(applyPolishClientTaskRoute)[0] ?? {};
    const keys = await OWNER_KEYS;
    expect(sent.id).toBe(PARENT);
    expect(sent.polishId).toBe('p1');
    expect(await open(keys, bindings.title({ task: PARENT }), String(sent.title))).toBe(
      'Sharper title',
    );
    expect(
      await open(
        keys,
        bindings.input({ origin: { task: PARENT }, creator: 'user' }),
        String(sent.input),
      ),
    ).toBe('A **clearer** prompt');
    expect((await noteText(PARENT, sent.previous, 'event')).body).toContain('rough notes');
  });

  it('[web-230] a refused Apply prompt keeps the dialog open with the reason beside Apply prompt and in the toast', async () => {
    await seedPolish();
    world.failCommand = applyPolishClientTaskRoute.path;
    const { user } = openTask();
    await user.click(await screen.findByRole('button', { name: 'Apply polished prompt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Apply the polished prompt?' });
    await user.click(within(dialog).getByRole('button', { name: 'Apply prompt' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The prompt could not be applied. The server refused it in its current state.',
    );
    expect(toastOf()).toHaveTextContent(
      'The prompt could not be applied. The server refused it in its current state.',
    );
    expect(screen.getByRole('dialog', { name: 'Apply the polished prompt?' })).toBeInTheDocument();
  });

  it('[web-046] a server without apply-polish keeps the dialog open and says it does not offer it', async () => {
    world.features = world.features.filter((feature) => feature !== 'apply-polish');
    await seedPolish();
    const { user } = openTask();
    await user.click(await screen.findByRole('button', { name: 'Apply polished prompt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Apply the polished prompt?' });
    await user.click(within(dialog).getByRole('button', { name: 'Apply prompt' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The prompt could not be applied. This server does not offer it.',
    );
    expect(world.commandsTo(applyPolishClientTaskRoute)).toEqual([]);
  });

  it('[web-046] cancelling the confirmation sends nothing', async () => {
    await seedPolish();
    const { user } = openTask();
    await user.click(await screen.findByRole('button', { name: 'Apply polished prompt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Apply the polished prompt?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(world.commandsTo(applyPolishClientTaskRoute)).toEqual([]);
  });

  it('[web-046] a polish note for another task cannot be applied', async () => {
    await seedPolish('backlog', 'someone-else');
    openTask();

    expect(await screen.findByText(/not for this task's parent/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply polished prompt' })).not.toBeInTheDocument();
  });

  it('[web-046] a parent that moved on cannot be applied to', async () => {
    await seedPolish('running');
    openTask();

    expect(await screen.findByText(/no longer in Backlog or Needs me/i)).toBeInTheDocument();
  });
});

describe('link rules', () => {
  const rules = (list: readonly unknown[]) => JSON.stringify({ version: 1, rules: list });

  it('[web-047] turns text matching a rule into a link', async () => {
    world.linkRules = rules([
      { pattern: 'ABC-(\\d+)', url: 'https://tracker.example/browse/$1', flags: 'i' },
    ]);
    await world.seed({ id: ID, title: 'Linked', status: 'needs-me' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'agent', body: 'see abc-12 and `ABC-99` and [ABC-5](https://x.test)' },
    ]);
    openTask();

    const link = await screen.findByRole('link', { name: 'abc-12' });
    expect(link).toHaveAttribute('href', 'https://tracker.example/browse/12');
    expect(screen.queryByRole('link', { name: 'ABC-99' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ABC-5' })).toHaveAttribute('href', 'https://x.test');
  });

  it('[web-047] ignores a rule whose address is not http or whose pattern is invalid', async () => {
    world.linkRules = rules([
      { pattern: 'bad', url: 'javascript:alert(1)' },
      { pattern: '(', url: 'https://x.test' },
      { pattern: 'good', url: 'https://ok.test/$&' },
    ]);
    await world.seed({ id: ID, title: 'Linked', status: 'needs-me' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'bad ( good' }]);
    openTask();

    expect(await screen.findByRole('link', { name: 'good' })).toHaveAttribute(
      'href',
      'https://ok.test/good',
    );
    expect(screen.queryByRole('link', { name: 'bad' })).not.toBeInTheDocument();
  });

  it('[web-047] blocks remote images and shows their text', async () => {
    await world.seed({ id: ID, title: 'Images', status: 'needs-me' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'agent', body: '![tracking pixel](https://evil.test/p.png)' },
    ]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    expect(await within(thread).findByText('tracking pixel')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('pinned panel', () => {
  it('[web-048] is a region pinned to the bottom of the page, its body the scroll area', async () => {
    media.width = 768;
    await world.seed({ id: ID, title: 'Pinned', status: 'needs-me' });
    openTask();

    const region = await panel();
    expect(region.style.position).toBe('sticky');
    expect(region.style.bottom).toBe('0px');
    expect(region.style.maxHeight).toBe('50dvh');
    expect(region.style.overflow).toBe('hidden');
    expect(region.querySelector('[data-panel-body]')).not.toBeNull();
  });

  it.each([
    ['reply', { status: 'needs-me' }, 'Send & continue'],
    ['todo', { status: 'todo' }, 'Comment'],
    ['running', { status: 'running' }, 'Stop'],
  ] as const)(
    '[web-048] the %s state keeps its action row in the fixed foot, outside the scrolling body',
    async (_state, seed, name) => {
      await world.seed({ id: ID, title: 'Pinned', ...seed });
      openTask();

      const button = await panelButton(name);
      const region = await panel();
      const foot = region.querySelector('[data-panel-foot]');
      const body = region.querySelector('[data-panel-body]');
      expect(foot).toContainElement(button);
      expect(body).not.toContainElement(button);
      expect(body).toContainElement(within(region).getByRole('textbox', { name: 'Reply' }));
    },
  );

  it('[web-048] on a desktop it is a row under the scrolling conversation, not an overlay', async () => {
    await world.seed({ id: ID, title: 'Pinned', status: 'needs-me' });
    openTask();

    const region = await panel();
    expect(region.style.position).toBe('');
    expect(region.style.maxHeight).toBe('50dvh');
    expect(region.closest('[data-thread-scroll]')).toBeNull();
    expect(document.querySelector('[data-thread-scroll]')).not.toBeNull();
  });

  it('[web-049] rises above the on-screen keyboard and stays within half of what is visible', async () => {
    const listeners = new Map<string, () => void>();
    const viewport = {
      height: 800,
      offsetTop: 0,
      scale: 1,
      addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    media.width = 768;
    await world.seed({ id: ID, title: 'Keyboard', status: 'needs-me' });
    openTask();
    const region = await panel();
    expect(region.style.bottom).toBe('0px');
    expect(region.style.maxHeight).toBe('400px');

    viewport.height = 440;
    act(() => listeners.get('resize')?.());

    await waitFor(() => expect(region.style.bottom).toBe('360px'));
    expect(region.style.maxHeight).toBe('220px');

    viewport.offsetTop = 40;
    act(() => listeners.get('scroll')?.());

    await waitFor(() => expect(region.style.bottom).toBe('320px'));
  });

  it('[web-049] follows a keyboard on a zoomed page and takes a zoom alone for no keyboard', async () => {
    const listeners = new Map<string, () => void>();
    const viewport = {
      height: 319,
      offsetTop: 0,
      scale: 1.14,
      addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 664 });
    media.width = 768;
    await world.seed({ id: ID, title: 'Zoom', status: 'needs-me' });
    openTask();
    const region = await panel();
    expect(region.style.bottom).toBe('345px');
    expect(region.style.maxHeight).toBe('159px');

    Object.assign(viewport, { scale: 3, height: 221, offsetTop: 200 });
    act(() => listeners.get('resize')?.());

    await waitFor(() => expect(region.style.bottom).toBe('0px'));
    expect(region.style.maxHeight).toBe('331px');
  });
});

describe('actions on a running task', () => {
  const quietSince = (ms: number) => isoAt(-ms);

  it('[web-050] Send, Stop & send, Stop and Comment each reach the right route', async () => {
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    const { user } = openTask();
    const box = await replyBox();

    await user.type(box, 'first message');
    await user.click(await panelButton('Send'));
    await waitFor(() => expect(world.commandsTo(sendClientTaskRoute)).toHaveLength(1));
    expect((await noteText(ID, world.commandsTo(sendClientTaskRoute)[0]?.message)).body).toBe(
      'first message',
    );
    await waitFor(() => expect(box).toHaveValue(''));

    await user.type(box, 'second message');
    await user.click(await panelButton('Stop & send'));
    await waitFor(() => expect(world.commandsTo(stopClientTaskRoute)).toHaveLength(1));
    expect((await noteText(ID, world.commandsTo(stopClientTaskRoute)[0]?.message)).body).toBe(
      'second message',
    );
  });

  it('[web-050] Stop sends no message and Comment does not reach the run', async () => {
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    const { user } = openTask();
    await user.type(await replyBox(), 'only a comment');
    await user.click(await panelButton('Comment'));

    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    expect(world.commandsTo(replyClientTaskRoute)[0]).toMatchObject({ id: ID, resume: false });
    expect(world.commandsTo(sendClientTaskRoute)).toEqual([]);
  });

  it('[web-050] Stop asks the server to stop without a message', async () => {
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    const { user } = openTask();
    await user.click(await panelButton('Stop'));

    await waitFor(() => expect(world.commandsTo(stopClientTaskRoute)).toEqual([{ id: ID }]));
  });

  it('[web-050] Send needs text', async () => {
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    openTask();

    expect(await panelButton('Send')).toBeDisabled();
    expect(await panelButton('Stop & send')).toBeDisabled();
    expect(await panelButton('Comment')).toBeDisabled();
    expect(await panelButton('Stop')).toBeEnabled();
  });

  it('[web-050] Take back appears only after 20 quiet minutes and asks first', async () => {
    await world.seed({
      id: ID,
      title: 'Quiet',
      status: 'running',
      overrides: { lastActiveAt: quietSince(minutes(19)) },
    });
    const { user } = openTask();
    await panel();
    expect(screen.queryByRole('button', { name: 'Take back' })).not.toBeInTheDocument();

    world.task(ID).lastActiveAt = quietSince(minutes(21));
    await act(async () => world.push('changed'));

    const takeBack = await screen.findByRole('button', { name: 'Take back' });
    await waitFor(
      async () => {
        await user.click(takeBack);
        screen.getByRole('dialog', { name: 'Take the task back?' });
      },
      { timeout: 2000 },
    );
    const dialog = screen.getByRole('dialog', { name: 'Take the task back?' });
    expect(world.commandsTo(takeBackClientTaskRoute)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Take back' }));
    await waitFor(() => expect(world.commandsTo(takeBackClientTaskRoute)).toEqual([{ id: ID }]));
  });

  it('[web-050] [web-513] a refused action says why in the error line, keeps the text and can be tried again', async () => {
    world.failCommand = sendClientTaskRoute.path;
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    const { user } = openTask();
    const box = await replyBox();
    await user.type(box, 'will be refused');
    const frozen = vi.spyOn(performance, 'now').mockReturnValue(performance.now());
    await user.click(await panelButton('Send'));

    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    expect(errorLine()).toHaveTextContent(
      'Nothing was changed. The server refused it in its current state.',
    );
    expect(toastOf()).toHaveTextContent(
      'Nothing was changed. The server refused it in its current state.',
    );
    expect(box).toHaveValue('will be refused');

    world.failCommand = null;
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(world.commandsTo(sendClientTaskRoute)).toHaveLength(2));
    frozen.mockRestore();
    expect(errorLine()).toBeNull();
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('[web-513] Try again sends the text as edited since the refusal, then empties the box', async () => {
    world.failCommand = sendClientTaskRoute.path;
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    const { user } = openTask();
    const box = await replyBox();
    await user.type(box, 'first wording');
    await user.click(await panelButton('Send'));
    const again = await screen.findByRole('button', { name: 'Try again' });

    await user.clear(box);
    await user.type(box, 'second wording');
    world.failCommand = null;
    await user.click(again);

    await waitFor(() => expect(box).toHaveValue(''));
    const sent = world.commandsTo(sendClientTaskRoute);
    expect(sent).toHaveLength(2);
    expect((await noteText(ID, sent[1]?.message)).body).toBe('second wording');
  });

  it('[web-513] Try again with the box emptied since sends nothing and drops the error', async () => {
    world.failCommand = sendClientTaskRoute.path;
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    const { user } = openTask();
    const box = await replyBox();
    await user.type(box, 'first wording');
    await user.click(await panelButton('Send'));
    const again = await screen.findByRole('button', { name: 'Try again' });

    await user.clear(box);
    world.failCommand = null;
    await user.click(again);

    await waitFor(() => expect(errorLine()).toBeNull());
    expect(world.commandsTo(sendClientTaskRoute)).toHaveLength(1);
  });
});

describe('actions in Needs me and Done', () => {
  for (const status of ['needs-me', 'done'] as const) {
    it(`[web-051] ${status} offers every action`, async () => {
      await world.seed({ id: ID, title: 'Finished', status });
      const { user } = openTask();

      for (const name of ['Send & continue', 'Comment']) {
        expect(await panelButton(name)).toBeVisible();
      }
      expect(await taskMenuItems(user)).toEqual(
        expect.arrayContaining(['Re-run fresh', 'Move to Backlog', 'Close']),
      );
      expect(within(await panel()).queryByRole('button', { name: 'More' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
      expect(within(await panel()).queryByRole('button', { name: 'Mark done' }) === null).toBe(
        status === 'done',
      );
    });
  }

  it('[web-051] Send & continue replies with resume and Comment without', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    const box = await replyBox();

    await user.type(box, 'carry on');
    await user.click(await panelButton('Send & continue'));
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    expect(world.commandsTo(replyClientTaskRoute)[0]).toMatchObject({ id: ID, resume: true });

    await user.type(box, 'just a note');
    await waitFor(
      async () => {
        await user.click(await panelButton('Comment'));
        expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(2);
      },
      { timeout: 2000 },
    );
    expect(world.commandsTo(replyClientTaskRoute)[1]).toMatchObject({ id: ID, resume: false });
  });

  it('[web-051] mod+Enter in the reply box sends and continues', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    await user.type(await replyBox(), 'quick{Control>}{Enter}{/Control}');

    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    expect(world.commandsTo(replyClientTaskRoute)[0]).toMatchObject({ resume: true });
  });

  it('[web-051] Re-run fresh asks the server to start over', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Re-run fresh');

    await waitFor(() => expect(world.commandsTo(rerunClientTaskRoute)).toEqual([{ id: ID }]));
  });

  it('[web-051] Move to Backlog moves the task', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Move to Backlog');

    await waitFor(() => expect(world.moves).toEqual([{ id: ID, status: 'backlog' }]));
  });

  it('[web-051] Close closes the task', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Close');

    await waitFor(() =>
      expect(world.commandsTo(setClosedClientTaskRoute)).toEqual([{ id: ID, closed: true }]),
    );
  });

  it('[web-051] Mark done finishes the task', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    await user.click(await panelButton('Mark done'));

    await waitFor(() => expect(world.doneIds).toEqual([ID]));
  });
});

describe('ghost text', () => {
  const seedSuggestion = async (extra: readonly { author: 'user' | 'agent' }[] = []) => {
    await world.seed({ id: ID, title: 'Suggesting', status: 'needs-me' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'agent', body: 'Should I go on?', suggestion: 'Yes, go on.' },
      ...extra.map((entry, index) => ({
        id: `n${index + 2}`,
        author: entry.author,
        body: 'later',
      })),
    ]);
  };

  it('[web-052] shows the agent suggestion as ghost text and Tab accepts it', async () => {
    await seedSuggestion();
    const { user } = openTask();
    const box = await replyBox();

    expect(box).toHaveAttribute('placeholder', 'Yes, go on.');
    await user.click(box);
    await user.tab();
    expect(box).toHaveValue('Yes, go on.');
  });

  it('[web-052] shows no suggestion once the user has answered', async () => {
    await seedSuggestion([{ author: 'user' }]);
    openTask();

    expect(await replyBox()).not.toHaveAttribute('placeholder', 'Yes, go on.');
  });

  it('[web-052] Tab with text already typed keeps the text', async () => {
    await seedSuggestion();
    const { user } = openTask();
    const box = await replyBox();
    await user.type(box, 'mine');

    expect(box).toHaveValue('mine');
    expect(box).not.toHaveAttribute('placeholder', 'Yes, go on.');
  });
});

describe('actions per status', () => {
  it('[web-053] a delayed Todo task offers Run now', async () => {
    await world.seed({
      id: ID,
      title: 'Delayed',
      status: 'todo',
      overrides: { notBefore: isoAt(minutes(90)) },
    });
    const { user } = openTask();
    await user.click(await panelButton('Run now'));

    await waitFor(() =>
      expect(world.commandsTo(setNotBeforeClientTaskRoute)).toEqual([{ id: ID, notBefore: null }]),
    );
  });

  it('[web-053] a Todo task that resumes can be stopped', async () => {
    await world.seed({ id: ID, title: 'Queued', status: 'todo', overrides: { next: 'resume' } });
    const { user } = openTask();
    await chooseTaskMenuItem(user, 'Stop');

    await waitFor(() => expect(world.commandsTo(stopClientTaskRoute)).toEqual([{ id: ID }]));
  });

  it('[web-053] a waiting task offers Wake now and Stop', async () => {
    await world.seed({
      id: ID,
      title: 'Waiting',
      status: 'waiting',
      overrides: { wakeAt: isoAt(minutes(30)) },
    });
    const { user } = openTask();
    expect(await panelButton('Send & continue')).toBeVisible();
    expect(await taskMenuItems(user)).toContain('Stop');
    await user.keyboard('{Escape}');
    await user.click(await panelButton('Wake now'));

    await waitFor(() => expect(world.commandsTo(wakeNowClientTaskRoute)).toEqual([{ id: ID }]));
  });

  it('[web-462] a follow-up an agent created that is not proposed has the panel of its status', async () => {
    await world.seed({
      id: ID,
      title: 'Started',
      status: 'todo',
      overrides: { createdBy: 'agent', proposed: false },
    });
    openTask();

    await panelButton('Comment');
    expect(await panelButtonNames()).toEqual(['Comment']);
  });

  it('[web-529] Reopen & send on a closed task is one reply with resume that carries the text', async () => {
    await world.seed({ id: ID, title: 'Closed', status: 'done', overrides: { closed: true } });
    const { user } = openTask();
    expect(await panelButton('Reopen & send')).toBeDisabled();

    await user.type(await replyBox(), 'one more thing');
    await user.click(await panelButton('Reopen & send'));

    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    const [sent] = world.commandsTo(replyClientTaskRoute);
    expect(sent).toMatchObject({ id: ID, resume: true });
    expect((await noteText(ID, sent?.message)).body).toBe('one more thing');
    expect(world.commandsTo(setClosedClientTaskRoute)).toEqual([]);
  });

  it('[web-529] a closed proposal offers no Reopen & send', async () => {
    await world.seed({
      id: ID,
      title: 'Discarded',
      status: 'backlog',
      overrides: { closed: true, createdBy: 'agent', proposed: true },
    });
    openTask();

    await panelButton('Reopen');
    expect(await panelButtonNames()).toEqual(['Comment', 'Reopen']);
  });

  it('[web-053] an unreadable prompt disables Move to Todo and says why', async () => {
    await world.seed({ id: ID, title: 'Parked', status: 'backlog' });
    world.task(ID).input = await seal(
      await OWNER_KEYS,
      bindings.title({ task: ID }),
      'sealed for another field',
    );
    openTask();

    expect(await panelButton('Move to Todo')).toBeDisabled();
    expect(
      within(await panel()).getByText('Move to Todo: The prompt cannot be read here.'),
    ).toBeVisible();
  });

  it('[web-053] a Backlog task offers Move to Todo', async () => {
    await world.seed({ id: ID, title: 'Parked', status: 'backlog' });
    const { user } = openTask();
    await user.click(await panelButton('Move to Todo'));

    await waitFor(() => expect(world.moves).toEqual([{ id: ID, status: 'todo' }]));
  });

  it("[web-030] a proposal's task page Start shows the prompt first and starts it with the edited prompt as the user's", async () => {
    await world.seed({
      id: ID,
      title: 'Proposed',
      status: 'backlog',
      prompt: 'Do the thing',
      overrides: { createdBy: 'agent', proposed: true },
    });
    const { user } = openTask();
    await user.click(await panelButton('Start'));
    const dialog = await screen.findByRole('dialog');
    const prompt = within(dialog).getByRole('textbox', { name: 'Prompt' });
    expect(prompt).toHaveValue('Do the thing');
    await user.clear(prompt);
    await user.type(prompt, 'Do it my way');
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    await waitFor(() => expect(world.moves).toHaveLength(1));
    const move = world.moves[0] ?? {};
    expect(move).toMatchObject({ id: ID, status: 'todo' });
    expect(
      await open(
        await OWNER_KEYS,
        bindings.input({ origin: { task: ID }, creator: 'user' }),
        String(move.startInput),
      ),
    ).toBe('Do it my way');
  });

  it('[web-053] a proposal can be discarded and has no Send & continue', async () => {
    await world.seed({
      id: ID,
      title: 'Proposed',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    const { user } = openTask();
    await user.click(await panelButton('Discard'));

    await waitFor(() =>
      expect(world.commandsTo(setClosedClientTaskRoute)).toEqual([{ id: ID, closed: true }]),
    );
    expect(screen.queryByRole('button', { name: 'Send & continue' })).not.toBeInTheDocument();
  });

  const seedProposal = () =>
    world.seed({
      id: ID,
      title: 'Proposed',
      status: 'backlog',
      prompt: 'Do the thing',
      overrides: { createdBy: 'agent', proposed: true },
    });

  const startFromDialog = async (user: ReturnType<typeof renderApp>['user']) => {
    await user.click(await panelButton('Start'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));
  };

  it('[web-513] a refused Start of a proposal is started again by Try again', async () => {
    await seedProposal();
    world.refusedMoves = 'The task changed.';
    const { user } = openTask();
    await startFromDialog(user);
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(world.moves).toEqual([]);

    world.refusedMoves = null;
    await user.click(again);

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toMatchObject({ status: 'todo', startInput: expect.any(String) });
  });

  it.each([
    ['Move to Todo', 'backlog', 'The task could not be moved.'],
    ['Mark done', 'needs-me', 'Nothing was changed.'],
  ] as const)(
    '[web-513] a refused %s says that the task is running',
    async (name, status, lead) => {
      await world.seed({ id: ID, title: 'Taken', status });
      world.refusedMoves = 'The task changed.';
      world.failCommand = doneClientTaskRoute.path;
      const { user } = openTask();
      await user.click(await panelButton(name));

      const sentence = `${lead} It is running: wait until it reports back.`;
      await waitFor(() => expect(errorLine()).toHaveTextContent(sentence));
      expect(toastOf()).toHaveTextContent(sentence);
    },
  );

  it('[web-513] Try again after a refused Discard and then a refused Start starts and does not discard', async () => {
    await seedProposal();
    world.failCommand = setClosedClientTaskRoute.path;
    const { user } = openTask();
    await user.click(await panelButton('Discard'));
    await screen.findByRole('button', { name: 'Try again' });

    world.failCommand = null;
    world.refusedMoves = 'The task changed.';
    await startFromDialog(user);
    await waitFor(() => expect(errorLine()).toHaveTextContent('The task could not be moved.'));
    const again = await screen.findByRole('button', { name: 'Try again' });
    world.refusedMoves = null;
    await user.click(again);

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.commandsTo(setClosedClientTaskRoute)).toHaveLength(1);
  });

  it('[web-053] a closed task offers Reopen only', async () => {
    await world.seed({ id: ID, title: 'Closed', status: 'done', overrides: { closed: true } });
    const { user } = openTask();
    await user.click(await panelButton('Reopen'));

    await waitFor(() =>
      expect(world.commandsTo(setClosedClientTaskRoute)).toEqual([{ id: ID, closed: false }]),
    );
  });
});

describe('action panel groups', () => {
  it('[web-114] the reply row reads Comment, Mark done, Send & continue with only the last filled, disabled or not', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    openTask();

    expect(await panelButtonNames()).toEqual(['Comment', 'Mark done', 'Send & continue']);
    expect(await filledNames()).toEqual(['Send & continue']);
    expect(await panelButton('Send & continue')).toBeDisabled();
  });

  it('[web-114] the top menu holds Close last, after the other items', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    expect((await taskMenuItems(user)).at(-1)).toBe('Close');
  });

  it('[web-114] a running task reads Comment, Stop, Stop & send, Send with Send filled', async () => {
    await world.seed({ id: ID, title: 'Busy', status: 'running' });
    openTask();

    expect(await panelButtonNames()).toEqual(['Comment', 'Stop', 'Stop & send', 'Send']);
    expect(await filledNames()).toEqual(['Send']);
  });

  it('[web-114] a phone shows Comment once there is text and never a hint', async () => {
    media.phone = true;
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();

    expect(await panelButtonNames()).toEqual(['Mark done', 'Send & continue']);
    await user.type(await replyBox(), 'text');
    expect(await panelButtonNames()).toEqual(['Comment', 'Mark done', 'Send & continue']);
    expect((await panel()).querySelector('kbd')).toBeNull();
  });

  it('[web-114] a proposal starts with Discard and ends with Comment and a filled Start', async () => {
    await world.seed({
      id: ID,
      title: 'Proposed',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    openTask();

    expect(await panelButtonNames()).toEqual(['Discard', 'Comment', 'Start']);
    expect(await filledNames()).toEqual(['Start']);
    expect(screen.getByTitle('Proposed by an agent')).toHaveTextContent('Proposed');
  });

  it('[web-050] on a phone Take back asks first', async () => {
    media.phone = true;
    await world.seed({
      id: ID,
      title: 'Quiet',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(30)) },
    });
    const { user } = openTask();
    await user.click(await panelButton('Take back'));

    const dialog = await screen.findByRole('dialog', { name: 'Take the task back?' });
    expect(world.commandsTo(takeBackClientTaskRoute)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Take back' }));
    await waitFor(() => expect(world.commandsTo(takeBackClientTaskRoute)).toHaveLength(1));
  });

  it('[web-114] a queued Todo task has Comment as its filled primary', async () => {
    await world.seed({ id: ID, title: 'Queued', status: 'todo' });
    openTask();

    expect(await panelButtonNames()).toEqual(['Comment']);
    expect(await filledNames()).toEqual(['Comment']);
  });

  describe('the notice of a queued task', () => {
    const seedPinned = (overrides: Record<string, unknown>) =>
      world.seed({
        id: ID,
        title: 'Queued',
        status: 'todo',
        overrides: { machine: 'laptop', directoryId: DIRECTORY_REPO, ...overrides },
      });
    const notices = async () => {
      await panel();
      return screen.queryAllByRole('note').map((note) => note.textContent.trim());
    };

    beforeEach(() => {
      world.features = [...world.features, 'machine-presence'];
      world.onlineWithinSeconds = 270;
    });

    it('[web-121] says the task waits for an offline machine and when it was last seen', async () => {
      world.machines = [
        { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(10)) },
      ];
      await seedPinned({});
      openTask();

      await waitFor(async () =>
        expect(await notices()).toEqual([
          'laptop is offline, last seen 10 min ago. This task waits for it.',
        ]),
      );
    });

    it.each([
      ['its machine is online', { lastSeenAt: isoAt(-minutes(1)) }, {}],
      [
        'any machine may take it',
        { lastSeenAt: isoAt(-minutes(1)) },
        { machine: null, directoryId: null },
      ],
    ])('[web-121] says only queued when %s', async (_name, machine, overrides) => {
      world.machines = [{ name: 'laptop', clientStatus: 'current', ...machine }];
      await seedPinned(overrides);
      openTask();

      expect(await screen.findByText('queued')).toBeInTheDocument();
      expect(await notices()).toEqual([]);
    });

    it.each([
      {
        machine: null,
        directoryId: null,
        text: "Paused to free its slot. The next run resumes the agent's session.",
      },
      {
        machine: 'laptop',
        directoryId: DIRECTORY_REPO,
        text: "Paused to free its slot. The next run resumes the agent's session on laptop.",
      },
    ])(
      '[web-190] says a paused task that waits for nothing resumes the agent session ($machine)',
      async ({ machine, directoryId, text }) => {
        world.features = world.features.filter((feature) => feature !== 'machine-presence');
        await seedPinned({ paused: true, next: 'resume', machine, directoryId });
        openTask();

        await waitFor(async () => expect(await notices()).toEqual([text]));
      },
    );

    const WHY = 'laptop is stopped: its credentials command fails.';
    const stopLaptop = (): void => {
      world.features = [...world.features, 'stopped-workers'];
      world.stoppedWorkers = [{ name: 'laptop', reason: 'credentials', since: isoAt(0) }];
    };

    it.each([
      {
        name: 'stopped',
        minutesSilent: 1,
        stopped: true,
        text: `Paused. ${WHY} This task waits for it.`,
      },
      {
        name: 'silent',
        minutesSilent: 10,
        stopped: false,
        text: 'Paused. laptop is offline, last seen 10 min ago. This task waits for it.',
      },
      {
        name: 'online',
        minutesSilent: 1,
        stopped: false,
        text: "Paused to free its slot. The next run resumes the agent's session on laptop.",
      },
    ])(
      '[web-190] a paused task whose machine is $name, where the server reports stops',
      async ({ minutesSilent, stopped, text }) => {
        if (stopped) stopLaptop();
        else world.features = [...world.features, 'stopped-workers'];
        world.machines = [
          { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(minutesSilent)) },
        ];
        await seedPinned({ paused: true, next: 'resume' });
        openTask();

        await waitFor(async () => expect(await notices()).toEqual([text]));
      },
    );

    it('[web-696] a running task on a stopped machine says so, with no activity time', async () => {
      stopLaptop();
      world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(0) }];
      await seedPinned({ lastActiveAt: isoAt(-minutes(3)) });
      world.tasks = world.tasks.map((task) => ({ ...task, status: 'running' }));
      openTask();

      await waitFor(async () =>
        expect(await notices()).toEqual([`${WHY} This task is not running.`]),
      );
      expect(screen.queryByText(/^active /)).toBeNull();
    });
  });

  it('[web-114] a closed task shows its line and a filled Reopen', async () => {
    await world.seed({ id: ID, title: 'Closed', status: 'done', overrides: { closed: true } });
    openTask();

    expect(await filledNames()).toEqual(['Reopen']);
    expect(screen.getByText('This task is closed. Workers ignore it.')).toBeVisible();
  });

  it('[web-114] Take back is a danger text button with its own confirmation', async () => {
    await world.seed({
      id: ID,
      title: 'Quiet',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(30)) },
    });
    const { user } = openTask();
    await user.click(await panelButton('Take back'));

    const dialog = await screen.findByRole('dialog', { name: 'Take the task back?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Take back' })).toBeVisible();
  });
});

describe('submit key and hint by platform', () => {
  const sendsAndContinues = () =>
    waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));

  it('[web-114] on an Apple platform the hint reads the command key and Meta+Enter sends', async () => {
    stubPlatform('MacIntel');
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    const send = await panelButton('Send & continue');
    expect(send.querySelector('kbd')?.textContent).toBe('⌘⏎');

    await user.type(await replyBox(), 'with the command key');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(send).toBeEnabled();
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await sendsAndContinues();
  });

  it('[web-114] elsewhere the hint reads Ctrl and Ctrl+Enter sends while Meta+Enter does not', async () => {
    stubPlatform('Linux x86_64');
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    const send = await panelButton('Send & continue');
    expect(send.querySelector('kbd')?.textContent).toBe('CtrlEnter');

    await user.type(await replyBox(), 'with control');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(send).toBeEnabled();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await sendsAndContinues();
  });

  it('[web-114] an open question follows the platform too', async () => {
    stubPlatform('MacIntel');
    await seedQuestion();
    const { user } = openTask();
    await screen.findByRole('group', { name: 'Question' });
    const submit = await panelButton('Submit answer');
    expect(submit.querySelector('kbd')?.textContent).toBe('⌘⏎');

    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(submit).toBeEnabled();
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
  });
});

describe('focus after an action in the box', () => {
  const finished = async (phone = false) => {
    media.phone = phone;
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    return openTask();
  };

  it('[web-058] returns to the text field after a button sends the message', async () => {
    const { user } = await finished();
    await user.type(await replyBox(), 'noted');

    await user.click(await panelButton('Comment'));

    await waitFor(async () => expect(await replyBox()).toHaveValue(''));
    await waitFor(async () => expect(await replyBox()).toHaveFocus());
  });

  it('[web-058] returns to the text field after an action without text', async () => {
    const { user } = await finished();

    await user.click(await panelButton('Mark done'));

    await waitFor(async () => expect(await replyBox()).toHaveFocus());
  });

  it('[web-058] leaves focus on the button when the action is refused', async () => {
    world.failCommand = replyClientTaskRoute.path;
    const { user } = await finished();
    await user.type(await replyBox(), 'noted');
    const comment = await panelButton('Comment');

    await user.click(comment);

    await screen.findByRole('button', { name: 'Try again' });
    expect(await replyBox()).not.toHaveFocus();
  });

  it('[web-058] on a phone returns to the field only when the field had focus', async () => {
    const { user } = await finished(true);
    await user.type(await replyBox(), 'typed here');

    await user.click(await panelButton('Send & continue'));

    await waitFor(async () => expect(await replyBox()).toHaveValue(''));
    await waitFor(async () => expect(await replyBox()).toHaveFocus());
  });

  it('[web-058] on a phone leaves the keyboard closed when the field was not in use', async () => {
    const { user } = await finished(true);

    await user.click(await panelButton('Mark done'));

    await waitFor(() => expect(world.task(ID).status).toBe('done'));
    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'Task actions' })).queryByRole('button', {
          name: 'Mark done',
        }),
      ).not.toBeInTheDocument(),
    );
    expect(await replyBox()).not.toHaveFocus();
  });

  it('[web-058] on a phone returns to the field after an action pressed by key', async () => {
    const { user } = await finished(true);
    (await panelButton('Mark done')).focus();

    await user.keyboard('{Enter}');

    await waitFor(async () => expect(await replyBox()).toHaveFocus());
  });
});

describe('a stopping run', () => {
  it.each([
    ['desktop', false],
    ['phone', true],
  ])('[web-050] names Stop before Stop & send on a %s', async (_, phone) => {
    media.phone = phone;
    await world.seed({
      id: ID,
      title: 'Stopping',
      status: 'running',
      overrides: { stopRequested: true },
    });
    openTask();

    expect(await panel()).toHaveTextContent('Stop, Stop & send: Already stopping');
  });
});

describe('the key hint on Send', () => {
  it.each([
    ['while the run is active', 1],
    ['while Take back is offered', 45],
  ])('[web-050] is on Send %s', async (_, quiet) => {
    await world.seed({
      id: ID,
      title: 'Busy',
      status: 'running',
      overrides: { lastActiveAt: isoAt(minutes(-quiet)) },
    });
    openTask();

    expect((await panelButton('Send')).querySelector('kbd')).not.toBeNull();
  });
});

describe('an open question in the box', () => {
  it('[web-114] ends with Dismiss and a filled Submit answer', async () => {
    await seedQuestion();
    openTask();
    await screen.findByRole('group', { name: 'Question' });

    expect(await panelButtonNames()).toEqual(['Colour: Blue', 'Dismiss', 'Submit answer']);
    expect(await filledNames()).toEqual(['Submit answer']);
  });

  it('[web-527] an answer of text alone leaves the picks empty and sends the text as the note', async () => {
    await seedQuestion([SCOPE]);
    const { user } = openTask();
    await screen.findByRole('group', { name: 'Question' });
    expect(await panelButton('Submit answer')).toBeDisabled();

    await user.type(await replyBox(), 'Neither, keep it as it is');
    await user.click(await panelButton('Submit answer'));

    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    const [sent] = world.commandsTo(answerClientTaskRoute);
    const answers = await open(
      await OWNER_KEYS,
      bindings.note({ field: 'note.answers', taskId: ID, author: 'user', kind: 'answer' }),
      String(sent?.answers),
    );
    expect(JSON.parse(answers)).toEqual([{ picks: [], other: null }]);
    expect((await noteText(ID, sent?.message, 'answer')).body).toContain(
      'Neither, keep it as it is',
    );
    await waitFor(async () => expect(await replyBox()).toHaveValue(''));
  });

  it('[web-528] the summary follows each pick and a chip goes to its card', async () => {
    await seedQuestion([COLOUR, SCOPE]);
    const { user } = openTask();
    const question = await screen.findByRole('group', { name: 'Question' });
    const summary = within(await panel()).getByRole('list', { name: 'Your answers' });
    expect(
      within(summary)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['Colour: Blue', 'Scope: Not answered']);

    await user.click(within(question).getByRole('radio', { name: /Wide/ }));
    expect(within(summary).getByRole('button', { name: 'Scope: Wide' })).toBeInTheDocument();

    await user.click(within(summary).getByRole('button', { name: 'Scope: Wide' }));
    await waitFor(() =>
      expect(within(question).getByRole('radio', { name: /Narrow/ })).toHaveFocus(),
    );
  });

  it('[web-114] an unreadable question offers Dismiss in its card, over the box of the status', async () => {
    await world.seed({
      id: ID,
      title: 'Unreadable',
      status: 'needs-me',
      overrides: { openQuestion: true },
    });
    await world.seedNotes(ID, [
      { id: 'q1', author: 'agent', kind: 'question', body: 'Questions', questions: 'not json' },
    ]);
    const { user } = openTask();

    expect(await screen.findByText('The question cannot be read')).toBeVisible();
    expect(await panelButtonNames()).toEqual(['Comment', 'Send & continue']);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(world.commandsTo(dismissQuestionClientTaskRoute)).toHaveLength(1));
  });
});

describe('skills list', () => {
  const catalog = JSON.stringify({
    skills: [
      { name: 'review', description: 'Review the diff' },
      { name: 'deploy', description: 'Ship it' },
    ],
    dirs: { '/work/repo': [{ name: 'repo-only', description: 'Only here' }] },
  });

  beforeEach(() => {
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo' }];
    world.catalogs = [{ name: 'laptop', catalog }];
  });

  it('[web-054] typing / lists the skills of the task machine and its directory', async () => {
    await world.seed({
      id: ID,
      title: 'Skilled',
      status: 'needs-me',
      overrides: { machine: 'laptop', directoryId: DIRECTORY_REPO },
    });
    const { user } = openTask();
    const box = await replyBox();
    await waitFor(() => expect(world.requests.some((r) => r.includes('catalogs'))).toBe(true));
    await user.type(box, '/');

    const list = await screen.findByRole('listbox', { name: 'Skills' });
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(3));
    expect(within(list).getByRole('option', { name: /\/repo-only/ })).toBeInTheDocument();
  });

  it('[web-054] filters by what follows the slash and inserts the chosen skill', async () => {
    await world.seed({
      id: ID,
      title: 'Skilled',
      status: 'needs-me',
      overrides: { machine: 'laptop' },
    });
    const { user } = openTask();
    const box = await replyBox();
    await waitFor(() => expect(world.requests.some((r) => r.includes('catalogs'))).toBe(true));
    await user.type(box, 'please /rev');

    const list = await screen.findByRole('listbox', { name: 'Skills' });
    expect(within(list).getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');

    expect(box).toHaveValue('please /review ');
    expect(screen.queryByRole('listbox', { name: 'Skills' })).not.toBeInTheDocument();
  });

  it('[web-760] matches the part after the colon, whole-name matches first', async () => {
    world.catalogs = [
      {
        name: 'laptop',
        catalog: JSON.stringify({
          skills: [
            { name: 'm:slice-run', description: 'Run a slice' },
            { name: 'slice-other', description: 'Other' },
          ],
          dirs: {},
        }),
      },
    ];
    await world.seed({
      id: ID,
      title: 'Skilled',
      status: 'needs-me',
      overrides: { machine: 'laptop' },
    });
    const { user } = openTask();
    const box = await replyBox();
    await waitFor(() => expect(world.requests.some((r) => r.includes('catalogs'))).toBe(true));
    await user.type(box, '/slice');

    await screen.findByRole('listbox', { name: 'Skills' });
    const names = () =>
      within(screen.getByRole('listbox', { name: 'Skills' }))
        .getAllByRole('option')
        .map((o) => o.textContent ?? '');
    expect(names()).toHaveLength(2);
    expect(names()[0]).toContain('/slice-other');
    expect(names()[1]).toContain('/m:slice-run');

    await user.clear(box);
    await user.type(box, '/m:s');
    await waitFor(() => expect(names()).toHaveLength(1));
    expect(names()[0]).toContain('/m:slice-run');
  });

  it('[web-054] Escape closes the list and a task without a machine lists nothing', async () => {
    await world.seed({
      id: ID,
      title: 'Skilled',
      status: 'needs-me',
      overrides: { machine: 'laptop' },
    });
    const { user } = openTask();
    const box = await replyBox();
    await waitFor(() => expect(world.requests.some((r) => r.includes('catalogs'))).toBe(true));
    await user.type(box, '/');
    await screen.findByRole('listbox', { name: 'Skills' });
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('listbox', { name: 'Skills' })).not.toBeInTheDocument();
  });

  it('[web-054] a task without a machine has no skills', async () => {
    await world.seed({ id: ID, title: 'Skilled', status: 'needs-me' });
    const { user } = openTask();
    await user.type(await replyBox(), '/');

    expect(screen.queryByRole('listbox', { name: 'Skills' })).not.toBeInTheDocument();
  });
});

describe('questions', () => {
  const form = () => screen.findByRole('group', { name: 'Question' });
  const boxed = async () => within(await panel());

  it('[web-055] shows the form with the recommended option preselected', async () => {
    await seedQuestion();
    openTask();
    const question = await form();

    expect(within(question).getByRole('radio', { name: /Blue/ })).toBeChecked();
    expect(within(question).getByRole('radio', { name: /Red/ })).not.toBeChecked();
    expect(within(question).getByRole('radio', { name: /Green/ })).not.toBeChecked();
  });

  it('[web-048] a question keeps Submit answer and Dismiss in the fixed foot of the box', async () => {
    await seedQuestion([COLOUR, SCOPE]);
    openTask();
    const question = await form();

    const foot = (await panel()).querySelector('[data-panel-foot]');
    expect(foot).toContainElement(await panelButton('Submit answer'));
    expect(foot).toContainElement(await panelButton('Dismiss'));
    expect(within(question).getByRole('group', { name: SCOPE.question })).toBeInTheDocument();
  });

  it('[web-055] shows the options once, in the form, while the question is open', async () => {
    await world.seed({
      id: ID,
      title: 'Asking',
      status: 'running',
      overrides: { openQuestion: true },
    });
    await world.seedNotes(ID, [
      {
        id: 'q1',
        author: 'agent',
        kind: 'question',
        body: '- **Colour**: Which colour should the badge use?\n  - Red: A warm colour\n  - Blue (recommended): A cool colour',
        questions: [COLOUR],
      },
    ]);
    openTask();
    await form();

    const thread = screen.getByRole('region', { name: 'Thread' });
    expect(within(thread).getAllByText(/A warm colour/)).toHaveLength(1);
    expect(within(thread).queryByText(/Which colour should the badge use\?/)).toBeInTheDocument();
    expect(within(await form()).getByText(/A warm colour/)).toBeInTheDocument();
  });

  it('[web-669] puts what the agent said before its questions above their cards', async () => {
    await world.seed({
      id: ID,
      title: 'Asking',
      status: 'needs-me',
      overrides: { openQuestion: true },
    });
    await world.seedNotes(ID, [
      {
        id: 'q1',
        author: 'agent',
        kind: 'question',
        body: 'Two decisions on the badge.',
        questions: [COLOUR, SCOPE],
      },
    ]);
    openTask();
    const cards = await form();

    const thread = screen.getByRole('region', { name: 'Thread' });
    const said = within(thread).getByText('Two decisions on the badge.');
    expect(said.compareDocumentPosition(cards)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('[web-055] keeps Submit answer disabled and names the question without an answer', async () => {
    await seedQuestion([COLOUR, SCOPE]);
    const { user } = openTask();
    const question = await form();
    const submit = (await boxed()).getByRole('button', { name: 'Submit answer' });

    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute('title', '1 question not answered.');
    expect((await boxed()).getByRole('status')).toHaveTextContent('1 question not answered.');
    expect((await boxed()).getByRole('status')).toHaveClass('mantine-VisuallyHidden-root');

    await user.click(within(question).getByRole('radio', { name: /Blue/ }));
    expect((await boxed()).getByText('2 questions not answered.')).toBeInTheDocument();
    expect((await boxed()).queryByText(/Submit answer:/)).not.toBeInTheDocument();

    await user.click(within(question).getByRole('radio', { name: /Red/ }));
    await user.click(within(question).getByRole('radio', { name: /Wide/ }));
    expect(submit).toBeEnabled();
    expect(submit).not.toHaveAttribute('title');
    expect((await boxed()).queryByText(/not answered\./)).not.toBeInTheDocument();
  });

  it('[web-528] brings the first unanswered entry into view', async () => {
    await seedQuestion([COLOUR, SCOPE]);
    const scrolled = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    const { user } = openTask();
    const question = await form();
    const entries = within((await boxed()).getByRole('list', { name: 'Your answers' }));
    const shown = () =>
      scrolled.mock.contexts.filter((element) => (element as HTMLElement).tagName === 'LI').at(-1);
    await waitFor(() => expect(shown()).toHaveTextContent('Scope: Not answered'));

    await user.click(within(question).getByRole('radio', { name: /Blue/ }));

    await waitFor(() => expect(shown()).toBe(entries.getAllByRole('listitem')[0]));
  });

  it('[web-055] keeps the picks and the note when the answer is refused', async () => {
    await seedQuestion([COLOUR, SCOPE]);
    world.failCommand = answerClientTaskRoute.path;
    const { user } = openTask();
    const question = await form();
    await user.click(within(question).getByRole('radio', { name: /Red/ }));
    await user.click(screen.getByRole('radio', { name: /Wide/ }));
    await user.type(await replyBox(), 'mind the contrast');

    await user.click((await boxed()).getByRole('button', { name: 'Submit answer' }));
    await screen.findByRole('button', { name: 'Try again' });

    expect(within(question).getByRole('radio', { name: /Red/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Wide/ })).toBeChecked();
    expect(await replyBox()).toHaveValue('mind the contrast');
  });

  it('[web-055] a multiple choice question with nothing picked blocks Submit answer', async () => {
    await seedQuestion([
      {
        header: 'Parts',
        question: 'Which parts?',
        multiSelect: true,
        options: [{ label: 'Header' }, { label: 'Footer' }],
      },
    ]);
    const { user } = openTask();
    const question = await form();

    expect((await boxed()).getByRole('button', { name: 'Submit answer' })).toBeDisabled();
    expect((await boxed()).getByText('1 question not answered.')).toBeInTheDocument();
    await user.type(within(question).getByRole('textbox', { name: 'Other' }), 'Both');
    expect((await boxed()).getByRole('button', { name: 'Submit answer' })).toBeEnabled();
  });

  it('[web-055] says Answer sent. in the box and drops it after the saved delay', async () => {
    await seedQuestion();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = openTask();
    await form();
    await user.click((await boxed()).getByRole('button', { name: 'Submit answer' }));

    const sent = await screen.findByText('Answer sent.');
    const region = await panel();
    expect(region).toContainElement(sent);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVED_MS + 100);
    });
    expect(screen.queryByText('Answer sent.')).not.toBeInTheDocument();
  });

  it('[web-513] Try again sends the pick and note on screen, not the refused ones', async () => {
    await seedQuestion();
    world.failCommand = answerClientTaskRoute.path;
    const { user } = openTask();
    const question = await form();
    await user.click((await boxed()).getByRole('button', { name: 'Submit answer' }));
    const again = await screen.findByRole('button', { name: 'Try again' });

    await user.click(within(question).getByRole('radio', { name: /Green/ }));
    await user.type(await replyBox(), 'changed my mind');
    world.failCommand = null;
    await user.click(again);

    await screen.findByText('Answer sent.');
    const sent = world.commandsTo(answerClientTaskRoute);
    expect(sent).toHaveLength(2);
    const answers = await open(
      await OWNER_KEYS,
      bindings.note({ field: 'note.answers', taskId: ID, author: 'user', kind: 'answer' }),
      String(sent[1]?.answers),
    );
    expect(JSON.parse(answers)).toEqual([{ picks: ['Green'], other: null }]);
    expect((await noteText(ID, sent[1]?.message, 'answer')).body).toContain('changed my mind');
  });

  it('[web-055] number keys pick the option at that position', async () => {
    await seedQuestion();
    const { user } = openTask();
    const question = await form();
    within(question).getByRole('radio', { name: /Blue/ }).focus();

    await user.keyboard('1');
    expect(within(question).getByRole('radio', { name: /Red/ })).toBeChecked();
    await user.keyboard('3');
    expect(within(question).getByRole('radio', { name: /Green/ })).toBeChecked();
    expect(within(question).getByRole('radio', { name: /Red/ })).not.toBeChecked();
  });

  it('[web-055] mod+Enter submits a sealed answer and note', async () => {
    await seedQuestion([COLOUR, SCOPE]);
    const { user } = openTask();
    const question = await form();
    await user.click(
      within(within(question).getByRole('group', { name: SCOPE.question })).getByRole('radio', {
        name: /Wide/,
      }),
    );
    await user.type(await replyBox(), 'thanks');
    await user.keyboard('{Control>}{Enter}{/Control}');

    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    const sent = world.commandsTo(answerClientTaskRoute)[0] ?? {};
    const keys = await OWNER_KEYS;
    expect(sent.questionNoteId).toBe('q1');
    const answers = await open(
      keys,
      bindings.note({ field: 'note.answers', taskId: ID, author: 'user', kind: 'answer' }),
      String(sent.answers),
    );
    expect(JSON.parse(answers)).toEqual([
      { picks: ['Blue'], other: null },
      { picks: ['Wide'], other: null },
    ]);
    const message = await noteText(ID, sent.message, 'answer');
    expect(message.body).toContain('Blue');
    expect(message.body).toContain('Wide');
    expect(message.body).toContain('thanks');
  });

  it('[web-055] the Submit answer button sends the picks and Other text', async () => {
    await seedQuestion([COLOUR, SCOPE]);
    const { user } = openTask();
    const question = await form();
    await user.click(within(question).getByRole('radio', { name: /Red/ }));
    await user.type(
      within(within(question).getByRole('group', { name: SCOPE.question })).getByRole('textbox', {
        name: 'Other',
      }),
      'Only the intro',
    );
    await user.click((await boxed()).getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    const sent = world.commandsTo(answerClientTaskRoute)[0] ?? {};
    const answers = await open(
      await OWNER_KEYS,
      bindings.note({ field: 'note.answers', taskId: ID, author: 'user', kind: 'answer' }),
      String(sent.answers),
    );
    expect(JSON.parse(answers)).toEqual([
      { picks: ['Red'], other: null },
      { picks: [], other: 'Only the intro' },
    ]);
  });

  it('[web-055] a multiple choice question keeps every pick', async () => {
    await seedQuestion([
      {
        header: 'Parts',
        question: 'Which parts?',
        multiSelect: true,
        options: [{ label: 'Header' }, { label: 'Footer', recommended: true }, { label: 'Body' }],
      },
    ]);
    const { user } = openTask();
    const question = await form();
    expect(within(question).getByRole('checkbox', { name: /Footer/ })).toBeChecked();
    await user.click(within(question).getByRole('checkbox', { name: /Body/ }));
    await user.click((await boxed()).getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    const answers = await open(
      await OWNER_KEYS,
      bindings.note({ field: 'note.answers', taskId: ID, author: 'user', kind: 'answer' }),
      String(world.commandsTo(answerClientTaskRoute)[0]?.answers),
    );
    expect(JSON.parse(answers)).toEqual([{ picks: ['Footer', 'Body'], other: null }]);
  });

  it('[web-055] Dismiss drops the question without an answer', async () => {
    await seedQuestion();
    const { user } = openTask();
    await user.click((await boxed()).getByRole('button', { name: 'Dismiss' }));

    await waitFor(() =>
      expect(world.commandsTo(dismissQuestionClientTaskRoute)).toEqual([
        { id: ID, questionNoteId: 'q1' },
      ]),
    );
    expect(world.commandsTo(answerClientTaskRoute)).toEqual([]);
  });

  it('[web-056] typing in Other drops a single choice pick', async () => {
    await seedQuestion();
    const { user } = openTask();
    const question = await form();
    expect(within(question).getByRole('radio', { name: /Blue/ })).toBeChecked();
    await user.type(within(question).getByRole('textbox', { name: 'Other' }), 'x');

    expect(within(question).getByRole('radio', { name: /Blue/ })).not.toBeChecked();
    expect(within(question).getByRole('textbox', { name: 'Other' })).toHaveValue('x');
  });

  it('[web-056] picking the chosen option again leaves the question unanswered', async () => {
    await seedQuestion();
    const { user } = openTask();
    const question = await form();
    await user.click(within(question).getByRole('radio', { name: /Blue/ }));

    expect(within(question).getByRole('radio', { name: /Blue/ })).not.toBeChecked();
    expect((await boxed()).getByRole('button', { name: 'Submit answer' })).toBeDisabled();
  });

  it('[web-057] replaces the form with a notice when the server swaps the questions', async () => {
    await seedQuestion();
    const { user } = openTask();
    const question = await form();
    await user.click(within(question).getByRole('radio', { name: /Red/ }));

    world.threads.clear();
    await world.seedNotes(ID, [
      { id: 'q1', author: 'agent', kind: 'question', body: 'Questions', questions: [SCOPE] },
    ]);
    await act(async () => world.push('changed'));

    expect(await screen.findByText('The question changed')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Question' })).not.toBeInTheDocument();
    expect(world.commandsTo(answerClientTaskRoute)).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Show the changed questions' }));
    const changed = await form();
    expect(within(changed).getByRole('group', { name: SCOPE.question })).toBeInTheDocument();
    expect((await boxed()).getByRole('button', { name: 'Submit answer' })).toBeDisabled();
  });

  it('[web-057] a question this browser cannot read can only be dismissed', async () => {
    await world.seed({
      id: ID,
      title: 'Broken',
      status: 'running',
      overrides: { openQuestion: true },
    });
    await world.seedNotes(ID, [
      { id: 'q1', author: 'agent', kind: 'question', body: 'Questions', questions: { odd: 1 } },
    ]);
    openTask();

    expect(await screen.findByText('The question cannot be read')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Question' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled();
  });
});

describe('reply box', () => {
  const pushStatus = async (status: TaskStatus) => {
    world.task(ID).status = status;
    await act(async () => world.push('changed'));
  };

  it('[web-058] keeps the element, focus, caret and text when the status changes', async () => {
    await world.seed({ id: ID, title: 'Changing', status: 'running' });
    const { user } = openTask();
    const box = (await replyBox()) as HTMLTextAreaElement;
    await user.type(box, 'a draft typed while the run is going');
    box.setSelectionRange(5, 5);
    expect(box).toHaveFocus();

    await pushStatus('needs-me');
    await within(await panel()).findByRole('button', { name: 'Send & continue' });

    const after = within(await panel()).getByRole('textbox', { name: 'Reply' });
    expect(after).toBe(box);
    expect(after).toHaveFocus();
    expect(after).toHaveValue('a draft typed while the run is going');
    expect((after as HTMLTextAreaElement).selectionStart).toBe(5);
  });

  it('[web-058] keeps the typed text as the note of a question that arrives', async () => {
    await world.seed({ id: ID, title: 'Asks later', status: 'running' });
    const { user } = openTask();
    await user.type(await replyBox(), 'draft that belongs with the answer');

    world.task(ID).openQuestion = true;
    await world.seedNotes(ID, [
      { id: 'q1', author: 'agent', kind: 'question', body: 'Questions', questions: [COLOUR] },
    ]);
    await act(async () => world.push('changed'));

    await screen.findByRole('group', { name: 'Question' });
    expect(await replyBox()).toHaveValue('draft that belongs with the answer');
    expect(await replyBox()).toHaveFocus();
  });

  it('[web-058] Backspace outside a text field is not left to the browser, inside it still deletes', async () => {
    await world.seed({ id: ID, title: 'Backspace', status: 'needs-me' });
    const { user } = openTask();
    const box = await replyBox();
    await user.type(box, 'ab');
    await user.keyboard('{Backspace}');
    expect(box).toHaveValue('a');

    const outside = new KeyboardEvent('keydown', {
      key: 'Backspace',
      cancelable: true,
      bubbles: true,
    });
    screen.getByRole('heading', { name: 'Backspace' }).dispatchEvent(outside);
    expect(outside.defaultPrevented).toBe(true);
  });

  it('[web-058] keeps the typed reply only as a draft entry and never the decrypted task text', async () => {
    await world.seed({
      id: ID,
      title: 'Hidden decrypted title',
      status: 'needs-me',
      prompt: 'Hidden decrypted prompt',
    });
    const { user } = openTask();
    await user.type(await replyBox(), 'Typed draft text');

    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).toContain('Typed draft text');
    expect(stored).not.toMatch(/Hidden decrypted/);
  });
});

describe('the box between a command and the refreshed task', () => {
  const HELD_MS = 50;
  const holdRendering = () =>
    notifyManager.setScheduler((callback) => setTimeout(callback, HELD_MS));
  const boxButton = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.rumo-composer-actions button')].find(
      (button) => labelOf(button) === name,
    );
  const pressWhenBack = (name: string, press: (button: HTMLButtonElement) => void) => {
    const seen = { back: 0, held: false };
    const observer = new MutationObserver(() => {
      const button = boxButton(name);
      if (button === undefined) return;
      if (button.disabled) seen.held = true;
      else if (seen.held) {
        seen.held = false;
        seen.back += 1;
        press(button);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    return { seen, stop: () => observer.disconnect() };
  };
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, HELD_MS * 4)));
  const live = () => world.seed({ id: ID, title: 'Busy', status: 'running' });
  const gate = () => {
    let open = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { held, open };
  };
  const plain = [
    ['Stop', stopClientTaskRoute, live],
    ['Dismiss', dismissQuestionClientTaskRoute, () => seedQuestion()],
  ] as const;
  const ways = [
    ['pointer', (button: HTMLButtonElement) => fireEvent.click(button, { detail: 1 })],
    ['key', (button: HTMLButtonElement) => fireEvent.click(button, { detail: 0 })],
  ] as const;

  for (const [name, route, seed] of plain) {
    for (const [way, press] of ways) {
      it(`[web-114] ${name} stays unusable until the new state shows, by ${way}`, async () => {
        await seed();
        const { user } = openTask();
        const button = await panelButton(name);
        holdRendering();
        const watched = pressWhenBack(name, press);
        await user.click(button);

        await waitFor(() => expect(boxButton(name)).toBeUndefined());
        await settle();
        watched.stop();
        expect(watched.seen.back).toBe(0);
        expect(world.commandsTo(route)).toHaveLength(1);
      });
    }
  }

  it('[web-114] the submit key sends nothing more before the new state shows', async () => {
    await world.seed({ id: ID, title: 'Finished', status: 'needs-me' });
    const { user } = openTask();
    const box = await replyBox();
    await user.type(box, 'first');
    holdRendering();
    const watched = pressWhenBack('Send & continue', () =>
      fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }),
    );
    await user.click(await panelButton('Send & continue'));
    fireEvent.change(box, { target: { value: 'second' } });

    await waitFor(() => expect(boxButton('Send & continue')).toBeUndefined());
    await settle();
    watched.stop();
    expect(watched.seen.back).toBe(0);
    expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1);
    expect(box).toHaveValue('second');
  });

  it('[web-114] Mark done keeps the focus it is given as soon as it is usable after Dismiss', async () => {
    await seedQuestion();
    world.task(ID).status = 'needs-me';
    const { user } = openTask();
    const dismiss = await panelButton('Dismiss');
    const focused: HTMLButtonElement[] = [];
    const observer = new MutationObserver(() => {
      const button = boxButton('Mark done');
      if (button === undefined || button.disabled || focused.length > 0) return;
      button.focus();
      focused.push(button);
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    await user.click(dismiss);
    await waitFor(() => expect(focused).toHaveLength(1));
    observer.disconnect();
    await settle();

    expect(focused[0]).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(world.task(ID).status).toBe('done'));
  });

  it('[web-145] Start anyway is unusable while it runs', async () => {
    world.features = ['dependencies'];
    await world.seed({ id: 'blocker', title: 'Blocker', status: 'todo' });
    await world.seed({ id: ID, title: 'Waiting', status: 'todo' });
    world.dependencies.set(ID, ['blocker']);
    const { user } = openTask();
    const release = gate();
    await panelButton('Start anyway');
    world.holdWrites = release.held;
    await user.click(await panelButton('Start anyway'));

    await waitFor(() => expect(boxButton('Start anyway')).toBeDisabled());
    await act(async () => release.open());
  });

  it('[web-050] [web-513] a refused command gives the buttons and Try again back', async () => {
    await live();
    world.failCommand = stopClientTaskRoute.path;
    const { user } = openTask();
    await user.click(await panelButton('Stop'));

    const again = await screen.findByRole('button', { name: 'Try again' });
    await waitFor(() => expect(boxButton('Stop')).toBeEnabled());
    expect(again).toBeEnabled();
  });

  const unchanged = [
    ['the refreshed task is the same as before', () => undefined],
    ['the refetch fails', () => void (world.failReads = true)],
  ] as const;

  for (const [label, arrange] of unchanged) {
    it(`[web-050] the buttons come back when ${label}`, async () => {
      await live();
      const { user } = openTask();
      await user.type(await replyBox(), 'more');
      arrange();
      await user.click(await panelButton('Send'));

      await waitFor(() => expect(world.commandsTo(sendClientTaskRoute)).toHaveLength(1));
      await waitFor(() => expect(boxButton('Stop')).toBeEnabled(), { timeout: 8000 });
      await waitFor(() => expect(replyBox()).resolves.toHaveValue(''));
    }, 15_000);
  }

  it('[web-050] the buttons wait for a refetch that replaces ours, then come back', async () => {
    await live();
    const { user } = openTask();
    await panelButton('Stop');
    const reads = () =>
      world.requests.filter((request) => request.startsWith(`GET ${getClientTaskRoute.path}`))
        .length;
    const release = gate();
    world.holdReads = release.held;
    const before = reads();
    await user.click(await panelButton('Stop'));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    const ours = reads();
    await user.click(await screen.findByRole('combobox', { name: /^Priority: / }));
    await user.click(await screen.findByRole('option', { name: 'Urgent' }));
    await waitFor(() => expect(reads()).toBeGreaterThan(ours));
    await settle();
    expect(boxButton('Stop')).toBeDisabled();

    await act(async () => release.open());
    await waitFor(() => expect(boxButton('Mark done')).toBeEnabled());
    expect(boxButton('Stop')).toBeUndefined();
  });
});

describe('a message sent again', () => {
  const ROUTES = {
    reply: replyClientTaskRoute,
    send: sendClientTaskRoute,
    stop: stopClientTaskRoute,
  };
  const LOST = 'The connection to the server was lost. The message may have been sent.';
  const REPEATS = 'Sending it again will not repeat it.';

  beforeEach(() => {
    world.features = [...world.features, 'message-note-id'];
  });

  const task = (status: TaskStatus) => world.seed({ id: ID, title: 'Busy', status });
  const noteIds = (route: { path: string }) =>
    world.commandsTo(route).map((body) => body.noteId as string | undefined);
  const notes = () => (world.threads.get(ID) ?? []) as { id: string }[];
  const failed = () => waitFor(() => expect(errorLine()).not.toBeNull());
  const type = async (user: ReturnType<typeof openTask>['user'], text: string) =>
    user.type(await replyBox(), text);
  const press = async (user: ReturnType<typeof openTask>['user'], name: string) => {
    await waitFor(async () => expect(await panelButton(name)).toBeEnabled());
    await user.click(await panelButton(name));
  };
  const emptied = () => waitFor(async () => expect(await replyBox()).toHaveValue(''));
  const loseAnswerAndReload = (route: { path: string }) => {
    world.answerFates.set(route.path, 'answer-lost');
    world.failReads = true;
  };
  const reloadFails = async () => {
    await advance(5_000);
    await failed();
  };
  const reload = async () => {
    world.failReads = false;
    await act(async () => world.push('changed'));
  };

  it.each([
    ['Send & continue', 'needs-me', ROUTES.reply],
    ['Send', 'running', ROUTES.send],
    ['Comment', 'running', ROUTES.reply],
    ['Stop & send', 'running', ROUTES.stop],
  ] as const)(
    '[web-690] %s after a lost answer carries the same note id and writes one note',
    async (button, status, route) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await task(status);
      const { user } = openTask();
      await type(user, 'carry on');
      loseAnswerAndReload(route);
      await press(user, button);
      await reloadFails();
      expect(errorLine()).toHaveTextContent(`${LOST} ${REPEATS}`);

      await press(user, button);

      await advance(5_000);
      await emptied();
      expect(noteIds(route)).toEqual([expect.any(String), noteIds(route)[0]]);
      expect(notes()).toHaveLength(1);
    },
  );

  it('[web-690] a Send that never arrived keeps its id for Send & continue once the run ended', async () => {
    await task('running');
    const { user } = openTask();
    await type(user, 'carry on');
    world.neverArrives.add(ROUTES.send.path);
    await press(user, 'Send');
    await failed();

    world.task(ID).status = 'needs-me';
    await act(async () => world.push('changed'));
    await panelButton('Send & continue');
    // A press that lands as the buttons change is dropped.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 10_000);
    await press(user, 'Send & continue');

    await emptied();
    expect(noteIds(ROUTES.reply)).toEqual(noteIds(ROUTES.send));
    expect(notes()).toHaveLength(1);
  });

  it('[web-690] a message that never arrived goes with its id after the page is opened again', async () => {
    await task('needs-me');
    const first = openTask();
    await type(first.user, 'carry on');
    world.neverArrives.add(ROUTES.reply.path);
    await press(first.user, 'Send & continue');
    await failed();
    first.unmount();

    const { user } = openTask();
    await press(user, 'Send & continue');

    await emptied();
    expect(noteIds(ROUTES.reply)).toEqual([expect.any(String), noteIds(ROUTES.reply)[0]]);
    expect(notes()).toHaveLength(1);
  });

  const others = [
    ['with another intent', 'Comment', async () => undefined],
    [
      'with changed text',
      'Send & continue',
      async (user: ReturnType<typeof openTask>['user']) => type(user, ' now'),
    ],
    [
      'typed again after the box was emptied',
      'Send & continue',
      async (user: ReturnType<typeof openTask>['user']) => {
        await user.clear(await replyBox());
        await type(user, 'carry on');
      },
    ],
  ] as const;

  it.each(others)('[web-691] a message %s has another id', async (_name, first, change) => {
    await task('needs-me');
    const { user } = openTask();
    await type(user, 'carry on');
    world.neverArrives.add(ROUTES.reply.path);
    await press(user, first);
    await failed();

    await change(user);
    await press(user, 'Send & continue');

    await emptied();
    const [before, after] = noteIds(ROUTES.reply);
    expect(after).toEqual(expect.any(String));
    expect(after).not.toBe(before);
  });

  it('[web-691] the same text after a sent message has another id, even when the reload failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await task('running');
    const { user } = openTask();
    await type(user, 'carry on');
    world.failReads = true;
    await press(user, 'Send');
    await advance(5_000);
    await emptied();

    await type(user, 'carry on');
    await press(user, 'Send');

    await waitFor(() => expect(noteIds(ROUTES.send)).toHaveLength(2));
    expect(noteIds(ROUTES.send)[1]).not.toBe(noteIds(ROUTES.send)[0]);
  });

  it('[web-692] the box and the error line clear once the conversation shows the message', async () => {
    await task('running');
    const { user } = openTask();
    await type(user, 'carry on');
    world.answerFates.set(ROUTES.send.path, 'answer-lost');
    await press(user, 'Send');

    await emptied();
    await waitFor(() => expect(errorLine()).toBeNull());
    expect(world.commandsTo(ROUTES.send)).toHaveLength(1);

    await type(user, 'carry on');
    await press(user, 'Send');
    await waitFor(() => expect(noteIds(ROUTES.send)).toHaveLength(2));
    expect(noteIds(ROUTES.send)[1]).not.toBe(noteIds(ROUTES.send)[0]);
  });

  it('[web-692] text added before the conversation shows the message stays, without the line', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await task('running');
    const { user } = openTask();
    await type(user, 'carry on');
    loseAnswerAndReload(ROUTES.send);
    await press(user, 'Send');
    await reloadFails();
    await type(user, ' and more');

    await reload();

    await waitFor(() => expect(errorLine()).toBeNull());
    expect(await replyBox()).toHaveValue('carry on and more');
    await press(user, 'Send');
    await waitFor(() => expect(noteIds(ROUTES.send)).toHaveLength(2));
    expect(noteIds(ROUTES.send)[1]).not.toBe(noteIds(ROUTES.send)[0]);
  });

  it('[web-692] a box emptied by hand after a lost message takes its line along', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await task('running');
    const { user } = openTask();
    await type(user, 'carry on');
    loseAnswerAndReload(ROUTES.send);
    await press(user, 'Send');
    await reloadFails();
    expect(errorLine()).toHaveTextContent(`${LOST} ${REPEATS}`);

    await user.clear(await replyBox());

    expect(errorLine()?.textContent ?? '').not.toContain(REPEATS);
  });

  it('[web-692] a message that shows up under the line of another command leaves that line', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await task('needs-me');
    const { user } = openTask();
    await type(user, 'carry on');
    loseAnswerAndReload(ROUTES.reply);
    await press(user, 'Comment');
    await reloadFails();

    world.failCommand = doneClientTaskRoute.path;
    world.failReads = false;
    await press(user, 'Mark done');

    await emptied();
    expect(errorLine()).toHaveTextContent(
      'Nothing was changed. It is running: wait until it reports back.',
    );
  });

  it('[web-693] a message with no answer is given up, keeps its text and is tried again with its id', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await task('needs-me');
    const { user } = openTask();
    await type(user, 'carry on');
    world.answerFates.set(ROUTES.reply.path, 'never-answers');
    world.failReads = true;
    await press(user, 'Send & continue');
    await waitFor(() => expect(world.commandsTo(ROUTES.reply)).toHaveLength(1));
    expect(await panelButton('Send & continue')).toBeDisabled();

    await advance(CREATE_TIMEOUT_MS);
    await reloadFails();

    expect(errorLine()).toHaveTextContent(
      `The server took too long to answer. The message may have been sent. ${REPEATS}`,
    );
    expect(await replyBox()).toHaveValue('carry on');
    expect(await panelButton('Send & continue')).toBeEnabled();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(noteIds(ROUTES.reply)).toHaveLength(2));
    expect(noteIds(ROUTES.reply)[1]).toBe(noteIds(ROUTES.reply)[0]);
  });

  it.each([
    ['Send', ROUTES.send],
    ['Comment', ROUTES.reply],
    ['Stop & send', ROUTES.stop],
  ] as const)(
    '[web-693] %s on a server without message ids sends none and says to check first',
    async (button, route) => {
      world.features = [];
      await task('running');
      const { user } = openTask();
      await type(user, 'carry on');
      world.neverArrives.add(route.path);
      await press(user, button);
      await failed();

      expect(errorLine()).toHaveTextContent(
        `${LOST} Check the conversation before sending it again.`,
      );
      expect(world.commandsTo(route)[0]).not.toHaveProperty('noteId');
    },
  );
});
