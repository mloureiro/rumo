import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { bindings, open, seal } from '@rumo/sealing';
import {
  configureClientTaskRoute,
  getClientTaskRoute,
  removePrClientTaskRoute,
  setPriorityClientTaskRoute,
  stopWatchClientTaskRoute,
  rerunClientTaskRoute,
} from '@rumo/contract';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TRANSCRIPT_POLL_MS } from '../src/routes/task/RunsTab.js';
import { CI_WATCH, OWNER_KEYS, frozenClock, hours, isoAt, minutes } from './board-world.js';
import { inPlace, toastOf } from './page-helpers.js';
import { appRoutes } from '../src/app/index.js';
import { renderApp } from './render.js';
import { chooseTaskMenuItem, taskMenuItems } from './task-menu.js';
import { media } from './setup.js';
import {
  DIRECTORY_DOCS,
  DIRECTORY_REPO,
  PROJECT_HOME,
  PROJECT_WORK,
  SESSION,
  TaskWorld,
} from './task-world.js';

const ID = 't1';
const SCHEDULED_TITLE =
  'The title could not be saved. A scheduled task takes its title from its schedule.';

let world: TaskWorld;

const openTask = (id = ID, search = '') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: `/tasks/${id}${search}`, check: world.check, clock: frozenClock });
};

const openDetails = (id = ID) => openTask(id, '?tab=details');

const sealed = async (binding: Parameters<typeof seal>[1], text: string) =>
  seal(await OWNER_KEYS, binding, text);

const prOf = (id: string, url: string) => sealed(bindings.pr(id), url);

beforeEach(() => {
  world = new TaskWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'transcripts', 'watches'];
  world.projects = [
    { id: PROJECT_HOME, name: 'Home' },
    { id: PROJECT_WORK, name: 'Work' },
  ];
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/repo' },
    { id: DIRECTORY_DOCS, path: '/work/docs' },
  ];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('header and breadcrumb', () => {
  it('[web-001] a task page on a phone shows no bottom bar', async () => {
    media.phone = true;
    await world.seed({ id: ID, title: 'Ship the badge', status: 'needs-me' });
    openTask();

    expect(await screen.findByRole('heading', { name: 'Ship the badge' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('[web-037] leads back to the board and shows the icon, title, status and origin', async () => {
    await world.seed({ id: ID, title: 'Ship the badge', status: 'needs-me', icon: '🚀' });
    openTask();

    expect(await screen.findByRole('heading', { name: 'Ship the badge' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Back to Board' })).toBeNull();
    expect(screen.getByRole('button', { name: /Change icon/ })).toHaveTextContent('🚀');
    expect(screen.getByRole('status', { name: 'Task status' })).toHaveTextContent('Needs me');
    expect(screen.getByText('Created by you · 2 h ago')).toBeInTheDocument();
  });

  it('[web-037] a task link in the CLI form /t/<id> opens the task page', async () => {
    await world.seed({ id: ID, title: 'Ship the badge', status: 'todo' });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: `/t/${ID}`, check: world.check, clock: frozenClock });

    expect(await screen.findByRole('heading', { name: 'Ship the badge' })).toBeInTheDocument();
  });

  it('[web-037] titles the page after the task', async () => {
    await world.seed({ id: ID, title: 'Ship the badge', status: 'todo' });
    openTask();

    await screen.findByRole('heading', { name: 'Ship the badge' });
    expect(document.title).toBe('Ship the badge · Rumo');
  });

  it('[web-037] renaming seals the new title for the task and shows it', async () => {
    await world.seed({ id: ID, title: 'Old name', status: 'todo' });
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Old name' });

    await user.click(screen.getByRole('button', { name: 'Old name' }));
    const field = screen.getByRole('textbox', { name: 'Title' });
    await user.clear(field);
    await user.type(field, 'New name');
    await user.click(screen.getByRole('button', { name: 'Save title' }));

    expect(await screen.findByRole('heading', { name: 'New name' })).toBeInTheDocument();
    const sent = world.configures.at(-1);
    expect(sent?.id).toBe(ID);
    expect(await open(await OWNER_KEYS, bindings.title({ task: ID }), String(sent?.title))).toBe(
      'New name',
    );
  });

  it('[web-230] a refused rename keeps the form open with the reason as the title field error, and its toast leaves by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await world.seed({ id: ID, title: 'Old name', status: 'todo' });
    world.failCommand = configureClientTaskRoute.path;
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Old name' });

    await user.click(screen.getByRole('button', { name: 'Old name' }));
    const field = screen.getByRole('textbox', { name: 'Title' });
    await user.clear(field);
    await user.type(field, 'New name');
    await user.click(screen.getByRole('button', { name: 'Save title' }));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveAccessibleDescription(
        SCHEDULED_TITLE,
      ),
    );
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('New name');
    expect(screen.getByRole('alert')).toHaveTextContent(SCHEDULED_TITLE);
    expect(screen.getByRole('button', { name: 'Save title' })).toHaveFocus();

    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveAccessibleDescription(
      SCHEDULED_TITLE,
    );
  });

  it("[web-310] a task that cannot be loaded says so and why, in the app's words", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await world.seed({ id: ID, title: 'Ship the badge', status: 'todo' });
    const answer = world.fetch;
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) =>
      String(input).includes(getClientTaskRoute.path)
        ? Promise.resolve(
            new Response(
              JSON.stringify({ error: { code: 'internal', message: 'a phrase meant for logs' } }),
              { status: 500, headers: { 'content-type': 'application/json' } },
            ),
          )
        : answer(input, init),
    );
    renderApp({ path: `/tasks/${ID}`, check: world.check, clock: frozenClock });

    await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(
      /^Could not load the task\. The server could not finish the request\.$/,
    );
    expect(document.body).not.toHaveTextContent('a phrase meant for logs');
  });

  it('[web-231] a task not found is a danger alert notice whose title sits on its own line', async () => {
    openTask('missing');

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveAttribute('data-tone', 'danger');
    expect(within(notice).getByText('Task not found')).toHaveClass('rumo-notice-title');
    expect(notice).toHaveTextContent('This task does not exist or was removed.');
  });
});

describe('the top menu', () => {
  it.each([
    ['a phone', 375],
    ['a desktop', 1280],
  ])(
    '[web-037] %s reaches Rename, Edit prompt, Fork and Transcript from the menu',
    async (_tier, width) => {
      media.width = width;
      world.features = [...world.features, 'forks'];
      await world.seed({
        id: ID,
        title: 'Both',
        status: 'todo',
        overrides: { sessionId: SESSION },
      });
      const { user } = openTask();
      await screen.findByRole('heading', { name: 'Both' });

      expect(await taskMenuItems(user)).toEqual(['Rename', 'Edit prompt', 'Fork', 'Transcript']);
      await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
      expect(await screen.findByRole('textbox', { name: 'Title' })).toHaveValue('Both');
      await user.keyboard('{Escape}');
      expect(await screen.findByRole('heading', { name: 'Both' })).toHaveFocus();
    },
  );

  it('[web-038] priority is a pill with all four choices', async () => {
    await world.seed({ id: ID, title: 'Prioritised', status: 'todo' });
    const { user } = openTask();

    await user.click(await pill('Priority'));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Urgent',
      'High',
      'Normal',
      'Low',
    ]);
  });
});

describe('the top line', () => {
  it.each([
    ['backlog', 'Backlog'],
    ['todo', 'Todo'],
    ['waiting', 'Waiting'],
    ['running', 'Running'],
    ['needs-me', 'Needs me'],
    ['done', 'Done'],
  ] as const)('[web-514] a %s task shows its state and whole title', async (status, label) => {
    const title = 'A title long enough to be cut on one line '.repeat(4).trim();
    await world.seed({ id: ID, title, status });
    openTask();

    expect(await screen.findByRole('button', { name: title })).toHaveAttribute('title', title);
    expect(screen.getByRole('status', { name: 'Task status' })).toHaveTextContent(label);
  });
});

describe('the error line', () => {
  const FAILED = 'The agent stopped with an error on buildbox: boom.\n\nExit code 1.';
  const seedFailed = async () => {
    await world.seed({ id: ID, title: 'Broken', status: 'needs-me' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'system', kind: 'event', body: FAILED, by: 'buildbox' },
    ]);
  };

  it('[web-510] says why the run failed, keeps the rest under Details and offers Re-run fresh without a toast', async () => {
    await seedFailed();
    const { user } = openTask();

    const line = await screen.findByRole('alert');
    expect(line).toHaveTextContent('The agent stopped with an error on buildbox: boom.');
    expect(document.querySelector('.rumo-toasts [role="alert"]')).toBeNull();
    const details = screen.getByRole('button', { name: 'Details of the error' });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    await user.click(details);
    expect(
      screen.getByText(/Exit code 1\./, { selector: '.rumo-task-error-details pre' }),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Re-run fresh' }));
    await waitFor(() => expect(world.commandsTo(rerunClientTaskRoute)).toEqual([{ id: ID }]));
  });

  it('[web-510] keeps one line when an action fails over a failed run, and dismissing it leaves the run', async () => {
    await seedFailed();
    world.failCommand = rerunClientTaskRoute.path;
    const { user } = openTask();

    await user.click(await screen.findByRole('button', { name: 'Re-run fresh' }));

    const sentence = () => document.querySelectorAll('.rumo-task-error-sentence');
    await waitFor(() => expect(sentence()[0]).toHaveTextContent('Nothing was changed.'));
    expect(sentence()).toHaveLength(1);
    expect(toastOf()).toHaveTextContent('Nothing was changed.');

    await user.click(screen.getByRole('button', { name: 'Dismiss the error' }));
    expect(sentence()[0]).toHaveTextContent('boom.');
  });

  it.each([
    ['on a desktop leaves out the sentence the line shows', 1280, 'Exit code 1.'],
    ['below 75em holds the whole note', 768, FAILED],
  ])('[web-510] Details %s', async (_what, width, note) => {
    media.width = width;
    await seedFailed();
    const { user } = openTask();

    await user.click(await screen.findByRole('button', { name: 'Details of the error' }));

    expect(document.querySelector('.rumo-task-error-details pre')?.textContent).toBe(note);
  });

  it('[web-510] Details holds the other error once, with its own action', async () => {
    await seedFailed();
    world.failCommand = rerunClientTaskRoute.path;
    const { user } = openTask();

    await user.click(await screen.findByRole('button', { name: 'Re-run fresh' }));
    await user.click(await screen.findByRole('button', { name: 'Details of the error' }));

    const details = document.querySelector<HTMLElement>('.rumo-task-error-details') as HTMLElement;
    expect(details.textContent?.match(/boom\./g)).toHaveLength(1);
    expect(within(details).getByRole('button', { name: 'Re-run fresh' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('events in the conversation', () => {
  it.each([
    ['a machine', 'buildbox', ' by buildbox'],
    ['the owner', 'owner', ' by you'],
    ['nobody known', null, ''],
  ])('[web-515] a move by %s names who and when', async (_name, by, who) => {
    await world.seed({ id: ID, title: 'Moved', status: 'todo' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'server', kind: 'event', body: 'Moved from backlog to todo.', by },
    ]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    const event = await within(thread).findByRole('article', { name: 'Server note' });
    expect(event.textContent).toMatch(
      new RegExp(`^Moved from Backlog to Todo${who} · [^·]*\\d{1,2}:\\d{2}`),
    );
  });

  it('[web-515] a failure shows its first sentence and the rest behind Show details', async () => {
    await world.seed({ id: ID, title: 'Broke', status: 'needs-me' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'system', kind: 'event', body: 'Boom on buildbox.\n\nExit code 1.' },
    ]);
    const { user } = openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    const event = await within(thread).findByRole('article', { name: /note$/ });
    expect(event).toHaveTextContent(/^Boom on buildbox · /);
    expect(within(event).getByText('Exit code 1.')).not.toBeVisible();
    await user.click(within(event).getByRole('button', { name: 'Show details' }));
    expect(within(event).getByText('Exit code 1.')).toBeVisible();
  });
});

describe('the old text of an edited prompt', () => {
  const OLD = 'Previous title: Fix it. Then ship\n\nPrevious prompt:\n\nrough notes';

  it.each([
    ['an event', 'event'],
    ['a comment, as the browser once did', 'comment'],
  ] as const)(
    '[web-619] shows the old title, and the old prompt behind Show details, when sealed as %s',
    async (_name, sealedAs) => {
      await world.seed({ id: ID, title: 'Sharper', status: 'backlog' });
      await world.seedNotes(ID, [
        { id: 'n1', author: 'user', kind: 'event', sealedAs, body: OLD, by: 'owner' },
      ]);
      const { user } = openTask();

      const thread = await screen.findByRole('region', { name: 'Thread' });
      const event = await within(thread).findByRole('article', { name: /note$/ });
      expect(event).toHaveTextContent(/^Previous title: Fix it\. Then ship · you · /);
      expect(within(event).getByText(/rough notes/)).not.toBeVisible();
      await user.click(within(event).getByRole('button', { name: 'Show details' }));
      expect(within(event).getByText(/rough notes/)).toBeVisible();
      expect(screen.queryByText('Parts of this task cannot be read here')).not.toBeInTheDocument();
    },
  );

  it('[web-619] does not read a comment of the user that was sealed as an event', async () => {
    await world.seed({ id: ID, title: 'Sharper', status: 'backlog' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'user', kind: 'comment', sealedAs: 'event', body: 'Hidden words' },
    ]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    expect(await within(thread).findByText('This note could not be read.')).toBeInTheDocument();
    expect(within(thread).queryByText('Hidden words')).not.toBeInTheDocument();
  });
});

describe('a closed task', () => {
  it('[web-514] says Closed in its top line whatever its status', async () => {
    await world.seed({ id: ID, title: 'Shut', status: 'done', overrides: { closed: true } });
    openTask();

    expect(await screen.findByRole('status', { name: 'Task status' })).toHaveTextContent('Closed');
  });
});

describe('tabs', () => {
  const tabs = () => screen.findByRole('navigation', { name: 'Task views' });

  it('[web-516] counts the conversation and runs, keeps the typed text and comes back with Back', async () => {
    await world.seed({ id: ID, title: 'Tabbed', status: 'needs-me' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'Done it' }]);
    await world.seedRun(ID, 'run-only-00001', []);
    const router = createMemoryRouter(appRoutes, { initialEntries: [`/tasks/${ID}`] });
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ router, check: world.check, clock: frozenClock });
    const nav = await tabs();
    await user.type(await screen.findByRole('textbox', { name: 'Reply' }), 'half typed');

    await user.click(await within(nav).findByRole('link', { name: /^Runs\s*1$/ }));

    expect(router.state.location.search).toBe('?tab=runs');
    expect(await screen.findByRole('region', { name: 'Runs' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Thread' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue('half typed');
    expect(within(nav).getByRole('link', { name: /^Conversation\s*1$/ })).not.toHaveAttribute(
      'aria-current',
    );

    await act(async () => void (await router.navigate(-1)));

    expect(await screen.findByRole('region', { name: 'Thread' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue('half typed');
  });

  it('[web-516] offers no Runs tab without transcripts, and an address naming it shows the conversation', async () => {
    world.features = [];
    await world.seed({ id: ID, title: 'No runs', status: 'todo' });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: `/tasks/${ID}?tab=runs`, check: world.check, clock: frozenClock });
    const nav = await tabs();

    expect(within(nav).queryByRole('link', { name: /^Runs/ })).toBeNull();
    expect(screen.getByRole('region', { name: 'Thread' })).toBeInTheDocument();
  });
});

describe('prompt in the thread', () => {
  const measured = (scrollHeight: number, clientHeight: number): void => {
    vi.spyOn(window.HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
    vi.spyOn(window.HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight);
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[web-045] heads the thread, collapsed while other entries follow, and opens in full', async () => {
    measured(120, 72);
    await world.seed({ id: ID, title: 'Prompted', status: 'needs-me', prompt: 'Do the thing' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'Done it' }]);
    const { user } = openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    const entries = await within(thread).findAllByRole('article');
    expect(entries[0]).toHaveAccessibleName('Prompt');
    expect(
      within(entries[0]!).getByText('Do the thing').closest('[data-collapsed]'),
    ).not.toBeNull();

    await user.click(within(thread).getByRole('button', { name: 'Show full prompt' }));
    expect(within(entries[0]!).getByText('Do the thing').closest('[data-collapsed]')).toBeNull();
    expect(within(thread).getByRole('button', { name: 'Show less' })).toBeInTheDocument();
  });

  it('[web-045] offers no Show full prompt when the collapsed prompt is not cut', async () => {
    measured(48, 48);
    await world.seed({ id: ID, title: 'Short', status: 'needs-me', prompt: 'One line' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'Done it' }]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    expect(await within(thread).findByText('One line')).toBeInTheDocument();
    expect(within(thread).queryByRole('button', { name: /^Show (full prompt|less)$/ })).toBeNull();
  });

  it('[web-045] heads the prompt with its name alone, whoever wrote it', async () => {
    await world.seed({
      id: ID,
      title: 'Proposed',
      status: 'backlog',
      prompt: 'Try this',
      overrides: { createdBy: 'agent', proposed: true },
    });
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    const prompt = await within(thread).findByRole('article', { name: 'Prompt' });
    expect(prompt).toHaveTextContent(/^Prompt\s*Try this/);
  });

  it('[web-045] shows the prompt in full when it is the only entry', async () => {
    await world.seed({ id: ID, title: 'Alone', status: 'todo', prompt: 'Only this' });
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    expect(await within(thread).findByText('Only this')).toBeInTheDocument();
    expect(within(thread).queryByRole('button', { name: 'Show full prompt' })).toBeNull();
  });
});

describe('follow-ups that started by themselves', () => {
  it.each([
    ['a started follow-up', { createdBy: 'agent', proposed: false }, true],
    ['a proposal', { createdBy: 'agent', proposed: true }, false],
    ["a user's task", { createdBy: 'user', proposed: false }, false],
  ] as const)('[web-461] the status line of %s', async (_name, overrides, marked) => {
    await world.seed({ id: ID, title: 'Card', status: 'todo', overrides });
    openTask();

    await screen.findByRole('heading', { name: 'Card' });

    expect(screen.queryByText('Started by agent') !== null).toBe(marked);
  });

  it('[web-494] the page still says what the card no longer does: it repeats, and its lane and borrowed slot', async () => {
    await world.seed({
      id: ID,
      title: 'Nightly',
      status: 'running',
      overrides: { scheduleId: 'sched1', machine: 'mac', lane: 'deep', borrowed: true },
    });
    openTask();

    const details = await screen.findByRole('complementary', { name: 'Details' });
    expect(within(details).getByText(/· running in deep$/)).toBeInTheDocument();
    const notes = screen.getAllByRole('note').map((note) => note.textContent.trim());
    expect(notes).toContain('Occurrence of a repeating task');
    expect(notes).toContain("Borrowed: Running in another lane's slot.");
  });

  it.each([
    ['nothing else to say', {}, 'Woken. The next free worker starts it.'],
    [
      'a session to resume',
      { next: 'resume', machine: 'mac' },
      'Woken. At the top of Todo: it resumes its session when a machine is free.',
    ],
  ] as const)('[web-494] a woken task in Todo with %s says so', async (_name, overrides, text) => {
    await world.seed({
      id: ID,
      title: 'Nightly',
      status: 'todo',
      overrides: { woken: true, ...overrides },
    });
    openTask();

    expect(await screen.findByText(text)).toHaveAttribute('role', 'note');
    expect(screen.getAllByText(/Woken/)).toHaveLength(1);
  });

  it.each([
    ['a pause', { paused: true }, 'Paused to free its slot.'],
    ['a delay', { notBefore: isoAt(minutes(90)) }, 'starts in'],
    ['a schedule slot', { held: true }, 'Waits for a slot:'],
  ] as const)('[web-494] %s wins over Woken', async (_name, overrides, line) => {
    await world.seed({
      id: ID,
      title: 'Nightly',
      status: 'todo',
      overrides: { woken: true, ...overrides },
    });
    openTask();

    expect(await screen.findByText(new RegExp(`^${line}`))).toBeInTheDocument();
    expect(screen.queryByText(/Woken/)).toBeNull();
  });

  it('[web-463] the thread entry links a known follow-up by its title and shows the id of an unknown one', async () => {
    await world.seed({ id: ID, title: 'Parent', status: 'needs-me' });
    await world.seed({ id: 'f1', title: 'Add the table', status: 'todo' });
    world.parentOf.set('f1', ID);
    await world.seedNotes(ID, [
      { id: 'n1', author: 'server', kind: 'event', body: 'Follow-up f1 started by itself.' },
      { id: 'n2', author: 'server', kind: 'event', body: 'Follow-up gone9 started by itself.' },
    ]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    const link = await within(thread).findByRole('link', { name: 'Add the table' });
    expect(link).toHaveAttribute('href', '/tasks/f1');
    expect(link.parentElement).toHaveTextContent('Follow-up Add the table started by itself ·');
    expect(within(thread).getByText(/^Follow-up gone9 started by itself/)).toBeInTheDocument();
  });
});

describe('seen state of a proposal', () => {
  const seed = (overrides: Record<string, unknown>) =>
    world.seed({ id: ID, title: 'Proposed work', status: 'backlog', overrides });

  it('[web-110] opening a proposal marks it seen once', async () => {
    world.features.push('proposal-seen');
    await seed({ proposed: true, createdBy: 'agent' });
    openTask();

    await screen.findByRole('heading', { name: 'Proposed work' });

    await waitFor(() => expect(world.seenCalls).toEqual([[ID]]));
  });

  it('[web-110] sends nothing when the server has no seen state', async () => {
    await seed({ proposed: true, createdBy: 'agent' });
    openTask();

    await screen.findByRole('heading', { name: 'Proposed work' });

    expect(world.seenCalls).toEqual([]);
  });

  it('[web-110] sends nothing for a task that is not a proposal', async () => {
    world.features.push('proposal-seen');
    await seed({});
    openTask();

    await screen.findByRole('heading', { name: 'Proposed work' });

    expect(world.seenCalls).toEqual([]);
  });
});

const pill = (name: string) => screen.findByRole('combobox', { name: new RegExp(`^${name}: `) });

type User = ReturnType<typeof openTask>['user'];

const pick = async (user: User, name: string, option: string | RegExp): Promise<void> => {
  await user.click(await pill(name));
  await user.click(await screen.findByRole('option', { name: option }));
};

const laneCatalog = (...lanes: string[]): string =>
  JSON.stringify({ lanes: lanes.map((name) => ({ name })) });

describe('details', () => {
  it('[web-113] shows Details beside the conversation on a desktop and in its own tab on a phone', async () => {
    await world.seed({ id: ID, title: 'Order', status: 'todo' });
    const desktop = openTask();
    const thread = await screen.findByRole('region', { name: 'Thread' });
    const details = await screen.findByRole('complementary', { name: 'Details' });
    expect(thread.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Details' })).toBeNull();
    desktop.unmount();

    media.phone = true;
    const phone = openTask();
    await screen.findByRole('region', { name: 'Thread' });
    expect(screen.queryByRole('region', { name: 'Details' })).toBeNull();
    await phone.user.click(screen.getByRole('link', { name: 'Details' }));
    expect(await screen.findByRole('region', { name: 'Details' })).toBeInTheDocument();
  });

  it('[web-113] a pill applies on pick, says Saved, and the switch and model go through configure', async () => {
    await world.seed({
      id: ID,
      title: 'Configure me',
      status: 'todo',
      overrides: { priority: 'high', effort: 'low', model: 'opus', autoDone: true },
    });
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Configure me' });

    expect(await pill('Priority')).toHaveAccessibleName('Priority: High');
    expect(await pill('Effort')).toHaveAccessibleName('Effort: low');
    expect(await pill('Model')).toHaveAccessibleName('Model: Opus');
    expect(screen.getByRole('switch', { name: 'Agent may mark it done' })).toBeChecked();

    await pick(user, 'Priority', 'Urgent');
    await waitFor(() => expect(world.priorities).toEqual([{ id: ID, priority: 'urgent' }]));
    expect(await screen.findByText('Saved')).toBeInTheDocument();

    await pick(user, 'Model', 'Sonnet');
    await pick(user, 'Effort', 'high');
    await pick(user, 'Model', 'Claude Code default');
    await user.click(screen.getByRole('switch', { name: 'Agent may mark it done' }));

    await waitFor(() =>
      expect(world.configures).toEqual([
        { id: ID, model: 'sonnet' },
        { id: ID, effort: 'high' },
        { id: ID, model: null },
        { id: ID, autoDone: false },
      ]),
    );
  });

  it('[web-755] an empty model and effort read as Claude Code’s own on the task page', async () => {
    await world.seed({ id: ID, title: 'Unset', status: 'todo' });
    openTask();
    await screen.findByRole('heading', { name: 'Unset' });

    expect(await pill('Model')).toHaveAccessibleName('Model: Claude Code default');
    expect(await pill('Effort')).toHaveAccessibleName('Effort: Claude Code default effort');
  });

  it('[web-457] an arrow pressed as soon as the Priority list opens moves from the current value', async () => {
    await world.seed({ id: ID, title: 'Arrow', status: 'todo' });
    openTask();
    await screen.findByRole('heading', { name: 'Arrow' });
    const priority = await pill('Priority');

    fireEvent.click(priority);
    fireEvent.keyDown(priority, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(priority, { key: 'Enter', code: 'Enter' });

    await waitFor(() => expect(world.priorities).toEqual([{ id: ID, priority: 'low' }]));
  });

  it('[web-113] a refused change shows Not saved beside the pill and keeps the server value', async () => {
    await world.seed({ id: ID, title: 'Refused', status: 'todo' });
    world.failCommand = setPriorityClientTaskRoute.path;
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Refused' });

    await pick(user, 'Priority', 'Urgent');

    expect(await inPlace('Not saved. Try again.')).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(toastOf()).toHaveTextContent('Not saved. Try again.');
    expect(screen.queryByText('Saved')).toBeNull();
    expect(await pill('Priority')).toHaveAccessibleName('Priority: Normal');
  });

  it('[web-113] the pill stays focusable while it saves and ignores another open', async () => {
    await world.seed({ id: ID, title: 'Keys', status: 'todo' });
    let release: () => void = () => undefined;
    world.holdWrites = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Keys' });
    const effort = await pill('Effort');

    effort.focus();
    await user.keyboard('{Enter}{ArrowDown}{Enter}');

    await waitFor(() => expect(effort).toHaveAttribute('aria-disabled', 'true'));
    expect(effort).toBeEnabled();
    expect(effort).toHaveFocus();
    await user.click(effort);
    expect(screen.queryByRole('listbox', { name: 'Effort' })).toBeNull();

    release();
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(effort).toHaveFocus();
  });

  it('[web-038] the project is changed from its pill', async () => {
    await world.seed({ id: ID, title: 'Move me', status: 'todo' });
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Move me' });

    await pick(user, 'Project', 'Work');

    await waitFor(() =>
      expect(world.projectChanges).toEqual([
        { id: ID, projectId: PROJECT_WORK, directoryId: null },
      ]),
    );
  });

  it('[web-038] any lane can be typed while no machine reports lanes, locked while running', async () => {
    await world.seed({ id: ID, title: 'Lanes', status: 'todo' });
    const first = openTask();
    expect(screen.queryByRole('textbox', { name: 'Lane' })).toBeNull();
    await pick(first.user, 'Lane', 'Other lane…');
    await first.user.type(await screen.findByRole('textbox', { name: 'Lane' }), 'fast{Enter}');
    await waitFor(() => expect(world.configures).toEqual([{ id: ID, lane: 'fast' }]));
    expect(await pill('Lane')).toHaveFocus();
    first.unmount();

    await world.seed({
      id: 'busy',
      title: 'Busy',
      status: 'running',
      overrides: { requestedLane: 'main' },
    });
    openTask('busy');
    await screen.findByRole('heading', { name: 'Busy' });
    expect(screen.queryByRole('textbox', { name: 'Lane' })).toBeNull();
    expect(
      screen.getAllByTitle('Locked while the task is running').map((value) => value.textContent),
    ).toContain('main');
    expect(screen.getByText(/Lane: Locked while the task is running$/)).toBeInTheDocument();
  });

  it('[web-038] lane is a pill listing the pinned machine lanes, or every machine lanes when unpinned', async () => {
    world.machines = [
      { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
      { name: 'mac-mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
    ];
    world.catalogs = [
      { name: 'laptop', catalog: laneCatalog('fast', 'slow') },
      { name: 'mac-mini', catalog: laneCatalog('slow', 'gpu') },
    ];
    await world.seed({ id: ID, title: 'Any', status: 'todo' });
    await world.seed({
      id: 'pinned',
      title: 'Pinned',
      status: 'todo',
      overrides: { machine: 'laptop', directoryId: DIRECTORY_REPO },
    });
    const unpinned = openTask();
    await unpinned.user.click(await pill('Lane'));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Any lane',
      'fast',
      'slow',
      'gpu',
    ]);
    unpinned.unmount();

    const pinned = openTask('pinned');
    await pinned.user.click(await pill('Lane'));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Any lane',
      'fast',
      'slow',
    ]);
    await pinned.user.click(screen.getByRole('option', { name: 'fast' }));
    await waitFor(() => expect(world.configures).toEqual([{ id: 'pinned', lane: 'fast' }]));
  });

  it('[web-113] labels are removed and added in place and sent sealed as the whole list', async () => {
    await world.seed({ id: ID, title: 'Labelled', status: 'todo', labels: ['a', 'b'] });
    const { user } = openTask();
    const section = await screen.findByRole('region', { name: 'Labels' });

    await user.click(within(section).getByRole('button', { name: 'Remove label a' }));
    await waitFor(() => expect(world.configures).toHaveLength(1));
    const keys = await OWNER_KEYS;
    expect(
      await open(keys, bindings.labels({ task: ID }), String(world.configures[0]?.labels)),
    ).toBe('["b"]');

    await user.click(await within(section).findByRole('button', { name: 'New label' }));
    await user.type(within(section).getByRole('textbox', { name: 'New label' }), 'urgent{Enter}');
    await waitFor(() => expect(world.configures).toHaveLength(2));
    expect(
      await open(keys, bindings.labels({ task: ID }), String(world.configures[1]?.labels)),
    ).toBe('["b","urgent"]');
  });

  it('[web-113] the task icon is changed and cleared from the title row', async () => {
    await world.seed({ id: ID, title: 'Iconic', status: 'todo', icon: '🚀' });
    const { user } = openTask();

    await user.click(await screen.findByRole('button', { name: /Change icon/ }));
    await user.click(screen.getByRole('button', { name: 'No icon' }));

    await waitFor(() => expect(world.configures).toEqual([{ id: ID, icon: null }]));
    expect(await screen.findByRole('button', { name: 'Add a task icon' })).toBeInTheDocument();
  });

  it('[web-113] the task icon picker opens and Escape closes it back to its trigger', async () => {
    await world.seed({ id: ID, title: 'Iconic', status: 'todo', icon: '🚀' });
    const { user } = openTask();

    const trigger = await screen.findByRole('button', { name: /Change icon/ });
    await user.click(trigger);
    expect(await screen.findByRole('button', { name: 'No icon' })).toBeVisible();
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('button', { name: 'No icon' })).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('[web-038] below 75em the Details tab shows every setting at once', async () => {
    media.phone = true;
    await world.seed({
      id: ID,
      title: 'Compact',
      status: 'todo',
      labels: ['x', 'y'],
      overrides: { machine: 'laptop', model: 'opus', effort: 'high' },
    });
    openDetails();

    const details = await screen.findByRole('region', { name: 'Details' });
    expect(await pill('Model')).toBeInTheDocument();
    expect(within(details).getByRole('region', { name: 'Labels' })).toHaveTextContent('x');
    expect(within(details).getByRole('button', { name: 'Details' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });
});

describe('the Details tab of a task pinned to an offline machine', () => {
  const seedPinned = (machine: string): Promise<unknown> =>
    world.seed({
      id: ID,
      title: 'Pinned',
      status: 'todo',
      overrides: { machine, directoryId: DIRECTORY_REPO },
    });
  const runsOn = () => screen.findByRole('combobox', { name: 'Runs on: laptop /work/repo' });

  beforeEach(() => {
    world.features = [...world.features, 'machine-presence'];
    world.onlineWithinSeconds = 270;
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(10)) }];
  });

  it.each([
    ['phone', 375],
    ['tablet', 800],
  ])('[web-121] marks the %s Runs on row with the offline icon', async (_tier, width) => {
    media.width = width;
    await seedPinned('laptop');
    openDetails();

    const pinned = await runsOn();
    await waitFor(() => expect(pinned.querySelector('[data-offline]')).not.toBeNull());
    expect(screen.getAllByText(/laptop is offline, last seen/).length).toBeGreaterThan(0);
  });

  it('[web-121] shows no mark while the machine is online', async () => {
    media.phone = true;
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) }];
    await seedPinned('laptop');
    openDetails();

    const pinned = await runsOn();
    await waitFor(() => expect(world.machineQueries.length).toBeGreaterThan(0));
    expect(pinned.querySelector('[data-offline]')).toBeNull();
    expect(screen.queryByText(/is offline/)).toBeNull();
  });
});

describe('runs on', () => {
  beforeEach(() => {
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) }];
  });

  const pickDirectory = async (user: User, path: string): Promise<void> => {
    await user.click(await pill('Runs on'));
    await user.click(await screen.findByRole('option', { name: path }));
  };

  it('[web-039] applies a new directory at once when the task has no session', async () => {
    await world.seed({
      id: ID,
      title: 'Placed',
      status: 'todo',
      overrides: { directoryId: DIRECTORY_REPO, machine: 'laptop' },
    });
    const { user } = openTask();
    await screen.findByRole('combobox', { name: 'Runs on: laptop /work/repo' });

    await pickDirectory(user, '/work/docs');

    await waitFor(() =>
      expect(world.configures).toEqual([
        { id: ID, place: { machine: 'laptop', directoryId: DIRECTORY_DOCS } },
      ]),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('[web-039] asks before dropping the session and sends nothing on Cancel', async () => {
    await world.seed({
      id: ID,
      title: 'Has session',
      status: 'needs-me',
      overrides: { directoryId: DIRECTORY_REPO, machine: 'laptop', sessionId: SESSION },
    });
    const { user } = openTask();
    await screen.findByRole('combobox', { name: 'Runs on: laptop /work/repo' });

    await pickDirectory(user, '/work/docs');
    let dialog = within(await screen.findByRole('dialog', { name: 'Change where it runs' }));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    expect(dialog.getByText(/session on laptop/)).toHaveTextContent(
      'Running it on laptop · /work/docs drops that session: the next run starts fresh there.',
    );
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(world.configures).toEqual([]);

    await pickDirectory(user, '/work/docs');
    dialog = within(await screen.findByRole('dialog', { name: 'Change where it runs' }));
    await user.click(dialog.getByRole('button', { name: 'Drop session and change' }));
    await waitFor(() =>
      expect(world.configures).toEqual([
        { id: ID, place: { machine: 'laptop', directoryId: DIRECTORY_DOCS } },
      ]),
    );
  });

  it.each([
    ['one watch', [CI_WATCH], 'Its watch CI #412 stops.'],
    [
      'two watches',
      [CI_WATCH, { ...CI_WATCH, id: 'fedcba9876543210', label: 'Review on #412' }],
      'Its watches CI #412 and Review on #412 stop.',
    ],
  ])('[web-660] says before the move that %s of the task stops', async (_name, watches, text) => {
    await world.seed({
      id: ID,
      title: 'Watching',
      status: 'needs-me',
      watches,
      overrides: { directoryId: DIRECTORY_REPO, machine: 'laptop', sessionId: SESSION },
    });
    const { user } = openTask();
    await screen.findByRole('combobox', { name: 'Runs on: laptop /work/repo' });

    await pickDirectory(user, '/work/docs');

    const dialog = await screen.findByRole('dialog', { name: 'Change where it runs' });
    expect(within(dialog).getByText(text)).toBeInTheDocument();
  });

  it('[web-039] opens a task pinned to an unlisted directory without unpinning it', async () => {
    world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', projectId: PROJECT_WORK }];
    await world.seed({
      id: ID,
      title: 'Elsewhere',
      status: 'todo',
      overrides: { directoryId: DIRECTORY_REPO, machine: 'laptop' },
    });
    openTask();

    await screen.findByRole('combobox', { name: 'Runs on: laptop /work/repo' });
    await waitFor(() =>
      expect(world.requests.some((request) => request.includes('machine=laptop'))).toBe(true),
    );
    await waitFor(() => expect(screen.getByRole('combobox', { name: /^Runs on/ })).toBeEnabled());
    expect(world.configures).toEqual([]);
  });

  it('[web-039] shows a legacy directory when the task has no directory id', async () => {
    const task = await world.seed({ id: ID, title: 'Legacy', status: 'todo' });
    task.legacyDirectory = await sealed(bindings.workdir({ task: ID }), '/old/place');
    openTask();

    expect(await screen.findByText('/old/place')).toBeInTheDocument();
  });

  it('[web-039] shows the legacy directory of a task made by a schedule, sealed under the schedule', async () => {
    const task = await world.seed({
      id: ID,
      title: 'Legacy occurrence',
      status: 'todo',
      overrides: { scheduleId: 'sched1' },
    });
    task.legacyDirectory = await sealed(bindings.workdir({ schedule: 'sched1' }), '/old/place');
    openTask();

    expect(await screen.findByText('/old/place')).toBeInTheDocument();
    expect(screen.queryByText('The working directory could not be read.')).toBeNull();
  });
});

describe('pull requests', () => {
  it('[web-040] lists each PR with its state and removes a reported one', async () => {
    await world.seed({
      id: ID,
      title: 'With PRs',
      status: 'needs-me',
      overrides: {
        prs: [
          { id: 'pr1', pr: await prOf(ID, 'https://example.test/pr/1'), state: 'open' },
          {
            id: 'pr2',
            pr: await prOf(ID, JSON.stringify({ url: 'https://example.test/pr/2', title: 'Fix' })),
            state: 'merged',
          },
        ],
      },
    });
    const { user } = openTask();

    const section = await screen.findByRole('region', { name: 'Pull requests' });
    const first = await within(section).findByRole('link', { name: 'https://example.test/pr/1' });
    expect(first).toHaveAttribute('href', 'https://example.test/pr/1');
    expect(within(section).getByRole('link', { name: 'Fix' })).toHaveAttribute(
      'href',
      'https://example.test/pr/2',
    );
    expect(within(section).getByText('Open')).toBeInTheDocument();
    expect(within(section).getByText('Merged')).toBeInTheDocument();

    await user.click(
      within(section).getByRole('button', {
        name: 'Remove pull request Fix',
      }),
    );

    await waitFor(() => expect(world.prRemovals).toEqual([{ id: ID, prId: 'pr2' }]));
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Fix' })).not.toBeInTheDocument(),
    );
  });

  it('[web-230] a pull request that could not be removed shows the reason under its row', async () => {
    await world.seed({
      id: ID,
      title: 'With a PR',
      status: 'needs-me',
      overrides: {
        prs: [{ id: 'pr1', pr: await prOf(ID, 'https://example.test/pr/1'), state: 'open' }],
      },
    });
    world.failCommand = removePrClientTaskRoute.path;
    const { user } = openTask();

    const section = await screen.findByRole('region', { name: 'Pull requests' });
    await user.click(
      await within(section).findByRole('button', {
        name: 'Remove pull request https://example.test/pr/1',
      }),
    );

    expect(await within(section).findByRole('alert')).toHaveTextContent(
      'The pull request could not be removed. The server refused it in its current state.',
    );
    expect(within(section).getByRole('link', { name: 'https://example.test/pr/1' })).toBeVisible();
  });

  it('[web-040] a GitHub pull request reads owner/repo#number and names its remove button after it', async () => {
    const url = 'https://github.com/acme/rumo/pull/191';
    await world.seed({
      id: ID,
      title: 'Labelled',
      status: 'needs-me',
      overrides: { prs: [{ id: 'pr1', pr: await prOf(ID, url), state: 'open' }] },
    });
    openTask();

    const section = await screen.findByRole('region', { name: 'Pull requests' });
    expect(await within(section).findByRole('link', { name: 'acme/rumo#191' })).toHaveAttribute(
      'href',
      url,
    );
    expect(
      within(section).getByRole('button', { name: 'Remove pull request acme/rumo#191' }),
    ).toBeInTheDocument();
  });

  it('[web-040] shows a PR whose link is not http as plain text', async () => {
    await world.seed({
      id: ID,
      title: 'Odd PR',
      status: 'needs-me',
      overrides: {
        prs: [
          {
            id: 'pr1',
            pr: await prOf(ID, JSON.stringify({ url: 'javascript:alert(1)', title: 'Sneaky' })),
            state: 'open',
          },
        ],
      },
    });
    openTask();

    const section = await screen.findByRole('region', { name: 'Pull requests' });
    expect(await within(section).findByText('Sneaky')).toBeInTheDocument();
    expect(within(section).queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('pull request states', () => {
  it('[web-040] each state has its word, an unknown state has none, and nothing claims a draft or checks', async () => {
    await world.seed({
      id: ID,
      title: 'States',
      status: 'needs-me',
      overrides: {
        prs: [
          { id: 'pr1', pr: await prOf(ID, 'https://example.test/pr/1'), state: 'open' },
          { id: 'pr2', pr: await prOf(ID, 'https://example.test/pr/2'), state: 'merged' },
          { id: 'pr3', pr: await prOf(ID, 'https://example.test/pr/3'), state: 'closed' },
          { id: 'pr4', pr: await prOf(ID, 'https://example.test/pr/4'), state: null },
        ],
      },
    });
    openTask();

    const section = await screen.findByRole('region', { name: 'Pull requests' });
    const rows = within(section).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'https://example.test/pr/1Open',
      'https://example.test/pr/2Merged',
      'https://example.test/pr/3Closed',
      'https://example.test/pr/4',
    ]);
    expect(within(section).queryByText(/draft|check/i)).toBeNull();
  });

  it('[web-040] the group heading counts the three states and leaves out the empty ones', async () => {
    media.phone = true;
    await world.seed({
      id: ID,
      title: 'Counted',
      status: 'needs-me',
      overrides: {
        prs: [
          { id: 'pr1', pr: await prOf(ID, 'https://example.test/pr/1'), state: 'open' },
          { id: 'pr2', pr: await prOf(ID, 'https://example.test/pr/2'), state: 'open' },
          { id: 'pr3', pr: await prOf(ID, 'https://example.test/pr/3'), state: 'closed' },
        ],
      },
    });
    openDetails();

    const group = await screen.findByRole('region', { name: 'Pull requests' });
    expect(within(group).getByText('2 open, 1 closed')).toBeInTheDocument();
  });
});

describe('attention mark for the client app', () => {
  const attention = (): string | null =>
    document.documentElement.getAttribute('data-rumo-attention');

  afterEach(() => {
    document.documentElement.removeAttribute('data-rumo-attention');
  });

  it('sets the attribute while the task needs me and clears it when the status changes', async () => {
    await world.seed({ id: ID, title: 'Ask me', status: 'needs-me' });
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Ask me' });
    expect(attention()).toBe('needs-me');

    await user.type(await screen.findByRole('textbox', { name: 'Reply' }), 'go on');
    await user.click(await screen.findByRole('button', { name: 'Send & continue' }));
    await waitFor(() => expect(attention()).toBeNull());
  });

  it('does not set the attribute for another status', async () => {
    await world.seed({ id: ID, title: 'Queued', status: 'todo' });
    openTask();
    await screen.findByRole('heading', { name: 'Queued' });
    expect(attention()).toBeNull();
  });

  it('clears the attribute when the page is left', async () => {
    await world.seed({ id: ID, title: 'Ask me', status: 'needs-me' });
    const { unmount } = openTask();
    await screen.findByRole('heading', { name: 'Ask me' });
    expect(attention()).toBe('needs-me');

    unmount();
    expect(attention()).toBeNull();
  });
});

describe('field alerts', () => {
  it('[web-041] an unreadable title and PR show alerts and the page still renders', async () => {
    const task = await world.seed({
      id: ID,
      title: 'Placeholder',
      status: 'todo',
      overrides: {
        prs: [{ id: 'pr1', pr: await prOf('another-task', 'https://x.test'), state: 'open' }],
      },
    });
    task.title = await sealed(bindings.title({ task: 'another-task' }), 'Sealed for another task');
    openTask();

    expect(await screen.findByRole('heading', { name: 'Unreadable task' })).toBeInTheDocument();
    const notice = (await screen.findByText('Parts of this task cannot be read here')).closest(
      '[role="note"]',
    );
    expect(notice).toHaveTextContent('The title of this task cannot be read.');
    expect(screen.getByText('Unreadable pull request')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Thread' })).toBeInTheDocument();
  });

  it('[web-041] watches that cannot be read show an alert', async () => {
    const task = await world.seed({ id: ID, title: 'Odd watches', status: 'todo' });
    task.watches = await sealed(bindings.watches(ID), 'not json');
    openTask();

    expect(await screen.findByText('The watches could not be read.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Odd watches' })).toBeInTheDocument();
  });

  it('[web-041] an unreadable note is marked and the others stay', async () => {
    await world.seed({ id: ID, title: 'Notes', status: 'todo' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'agent', body: 'Readable note' },
      { id: 'n2', author: 'agent', body: 'x' },
    ]);
    const broken = world.threads.get(ID)?.[1] as { body: string };
    broken.body = await sealed(bindings.title({ task: ID }), 'wrong binding');
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    expect(await within(thread).findByText('Readable note')).toBeInTheDocument();
    expect(within(thread).getByText('This note could not be read.')).toBeInTheDocument();
  });
});

describe('watches', () => {
  it('[web-044] lists each watch with a Stop watch button that stops it', async () => {
    await world.seed({ id: ID, title: 'Watching', status: 'waiting', watches: [CI_WATCH] });
    const { user } = openTask();

    const section = await screen.findByRole('region', { name: 'Watches' });
    expect(within(section).getByText('CI #412')).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Stop watch CI #412' }));

    await waitFor(() => expect(world.watchStopped).toEqual([{ id: ID, watchId: CI_WATCH.id }]));
    expect(await within(section).findByRole('button', { name: 'Stopping CI #412' })).toBeDisabled();
  });

  it('[web-044] names a command, a stream or a timer the agent named, whose label alone does not tell it apart', async () => {
    const watch = { status: 'starting', deadline: isoAt(hours(1)) };
    await world.seed({
      id: ID,
      title: 'Watching',
      status: 'waiting',
      watches: [
        {
          ...watch,
          id: 'a'.repeat(16),
          name: 'health',
          kind: 'command',
          label: 'command, every 1m',
        },
        { ...watch, id: 'b'.repeat(16), name: 'log', kind: 'stream', label: 'stream' },
        { ...watch, id: 'c'.repeat(16), name: 'timer', kind: 'timer', label: 'timer' },
      ],
    });
    openTask();

    const section = await screen.findByRole('region', { name: 'Watches' });
    expect(within(section).getByText('health · command, every 1m')).toBeInTheDocument();
    expect(within(section).getByText('log · stream')).toBeInTheDocument();
    expect(within(section).getByText('timer')).toBeInTheDocument();
    expect(screen.queryByText('The watches could not be read.')).not.toBeInTheDocument();
  });

  it('[web-230] a watch that could not be stopped shows the reason under its row and in the toast', async () => {
    await world.seed({ id: ID, title: 'Watching', status: 'waiting', watches: [CI_WATCH] });
    world.failCommand = stopWatchClientTaskRoute.path;
    const { user } = openTask();

    const section = await screen.findByRole('region', { name: 'Watches' });
    await user.click(await within(section).findByRole('button', { name: 'Stop watch CI #412' }));

    expect(await within(section).findByRole('alert')).toHaveTextContent(
      'The watch could not be stopped. The server refused it in its current state.',
    );
    expect(toastOf()).toHaveTextContent(
      'The watch could not be stopped. The server refused it in its current state.',
    );
  });
});

describe('thread', () => {
  it('[web-045] shows notes, server events, delivery state, questions and answers', async () => {
    await world.seed({ id: ID, title: 'Talk', status: 'needs-me' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'agent', body: 'I **finished** the build', by: 'builder' },
      { id: 'n2', author: 'server', kind: 'event', body: 'Moved to Needs me' },
      { id: 'n3', author: 'user', body: 'Please retry', deliveredAt: '2026-11-25T11:00:00.000Z' },
      { id: 'n4', author: 'user', body: 'Another one', pending: true },
      { id: 'n5', author: 'user', body: 'Later one', queued: true },
      {
        id: 'n6',
        author: 'agent',
        kind: 'question',
        body: 'One question',
        questions: [
          {
            header: 'Colour',
            question: 'Which colour?',
            options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue' }],
          },
        ],
      },
      { id: 'n7', author: 'user', kind: 'answer', body: 'Blue it is', answers: ['Blue'] },
    ]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    expect(await within(thread).findByText('finished')).toContainHTML('finished');
    expect(within(thread).getByText('finished').tagName).toBe('STRONG');
    expect(within(thread).getAllByText('Agent').length).toBeGreaterThan(0);
    expect(within(thread).getByText('Moved to Needs me')).toBeInTheDocument();
    expect(within(thread).getByText(/^Delivered/)).toBeInTheDocument();
    expect(within(thread).getByText('Sending…')).toBeInTheDocument();
    expect(within(thread).getByText('Queued')).toBeInTheDocument();
    expect(within(thread).getByText('Colour: Which colour?')).toBeInTheDocument();
    expect(within(thread).getByText('Red — Warm')).toBeInTheDocument();
    expect(within(thread).getAllByText('Blue')).toHaveLength(2);
    expect(within(thread).getByText(/· Answer/)).toBeInTheDocument();
  });

  it('[web-045] shows a server move and a priority change with status names and badges', async () => {
    await world.seed({ id: ID, title: 'Events', status: 'todo' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'server', kind: 'event', body: 'Moved from needs-me to todo.' },
      { id: 'n2', author: 'server', kind: 'event', body: 'Priority normal → urgent.' },
    ]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    const [move, priority] = await within(thread).findAllByRole('article', { name: 'Server note' });
    expect(move).toHaveTextContent('Moved from Needs me to Todo ·');
    expect(move?.querySelector('b')).toHaveTextContent('Todo');
    expect(priority).toHaveTextContent('Priority Normal → Urgent ·');
    expect(priority?.querySelectorAll('.mantine-Badge-root')).toHaveLength(1);
  });

  it('[web-045] markdown from notes cannot inject markup or scripts', async () => {
    await world.seed({ id: ID, title: 'Hostile', status: 'needs-me' });
    await world.seedNotes(ID, [
      {
        id: 'n1',
        author: 'agent',
        body: '<script>window.injected = true</script><img src=x onerror="window.injected = true">\n\n[go](javascript:alert(1)) and [safe](https://example.test)',
      },
    ]);
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    await within(thread).findByText(/and/);
    expect(thread.querySelector('script, img')).toBeNull();
    expect(within(thread).getByText('go').closest('a')?.getAttribute('href') ?? null).toBeNull();
    const safe = within(thread).getByRole('link', { name: 'safe' });
    expect(safe).toHaveAttribute('href', 'https://example.test');
    expect(safe).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('[web-045] follows a note that arrives and keeps the others', async () => {
    await world.seed({ id: ID, title: 'Live thread', status: 'running' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'First note' }]);
    const scrolled = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    openTask();
    await screen.findByText('First note');
    await waitFor(() =>
      expect(world.fetch.mock.calls.some(([url]) => String(url).includes('events'))).toBe(true),
    );
    expect(scrolled).toHaveBeenCalledTimes(1);

    await world.seedNotes(ID, [{ id: 'n2', author: 'agent', body: 'Second note' }]);
    await act(async () => world.push('changed'));

    expect(await screen.findByText('Second note')).toBeInTheDocument();
    expect(screen.getByText('First note')).toBeInTheDocument();
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it('[web-661] opens on the start of an open question', async () => {
    await world.seed({
      id: ID,
      title: 'Asking',
      status: 'needs-me',
      overrides: { openQuestion: true },
    });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'agent', body: 'First note' },
      {
        id: 'q1',
        author: 'agent',
        kind: 'question',
        body: 'Questions',
        questions: [{ header: 'Colour', question: 'Which?', multiSelect: false, options: [] }],
      },
    ]);
    const scrolled = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    openTask();

    await waitFor(() => expect(scrolled).toHaveBeenCalled());
    expect(scrolled.mock.calls[0]).toEqual([{ block: 'start' }]);
    expect(scrolled).not.toHaveBeenCalledWith({ block: 'end' });
    expect(scrolled.mock.contexts[0]).toHaveAttribute('data-kind', 'question');
  });

  it('[web-045] leaves the view alone for a note that arrives while the reader is higher up', async () => {
    await world.seed({ id: ID, title: 'Long thread', status: 'running' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'First note' }]);
    const scrolled = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    openTask();
    await screen.findByText('First note');
    await waitFor(() =>
      expect(world.fetch.mock.calls.some(([url]) => String(url).includes('events'))).toBe(true),
    );
    const column = document.querySelector('[data-thread-scroll]') as HTMLElement;
    Object.defineProperty(column, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(column, 'clientHeight', { configurable: true, value: 500 });
    fireEvent.scroll(column);

    await world.seedNotes(ID, [{ id: 'n2', author: 'agent', body: 'Second note' }]);
    await act(async () => world.push('changed'));

    expect(await screen.findByText('Second note')).toBeInTheDocument();
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['runs', 1280],
    ['details', 375],
  ])(
    '[web-045] a task opened on the %s tab shows the newest entry when the conversation is first shown',
    async (tab, width) => {
      media.width = width;
      media.phone = width < 768;
      await world.seed({ id: ID, title: 'Elsewhere', status: 'running' });
      await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'First note' }]);
      const scrolled = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
      const { user } = openTask(ID, `?tab=${tab}`);
      const nav = await screen.findByRole('navigation', { name: 'Task views' });
      await screen.findByText('First note');
      expect(scrolled).not.toHaveBeenCalled();

      await user.click(within(nav).getByRole('link', { name: /^Conversation/ }));

      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
    },
  );

  it('[web-045] never writes decrypted task content to web storage', async () => {
    await world.seed({
      id: ID,
      title: 'Secret title',
      status: 'needs-me',
      prompt: 'Secret prompt',
    });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'Secret note' }]);
    openTask();

    await screen.findByText('Secret note');
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toMatch(/Secret/);
  });
});

describe('the Details column', () => {
  const show = () => screen.findByRole('button', { name: /^Show details/ });

  it('[web-520] collapses to a named bar, stays so after a reload and opens again', async () => {
    await world.seed({ id: ID, title: 'Collapsible', status: 'todo' });
    const first = openTask();
    await first.user.click(await screen.findByRole('button', { name: 'Hide details' }));

    expect(await show()).toHaveAccessibleName('Show details');
    expect(await show()).toHaveFocus();
    expect(screen.queryByRole('region', { name: 'Labels' })).toBeNull();
    first.unmount();

    const again = openTask();
    await again.user.click(await show());

    expect(await screen.findByRole('region', { name: 'Labels' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide details' })).toHaveFocus();
  });

  it('[web-520] a group folds from its title and stays so on this device', async () => {
    await world.seed({ id: ID, title: 'Foldable', status: 'todo' });
    const first = openTask();
    const title = () => screen.findByRole('button', { name: 'Origin' });
    await first.user.click(await title());

    expect(await title()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(/^Created by you/)).not.toBeVisible();
    first.unmount();

    const again = openTask();
    expect(await title()).toHaveAttribute('aria-expanded', 'false');
    await again.user.click(await title());
    expect(screen.getByText(/^Created by you/)).toBeVisible();
  });

  it('[web-519] locks what a running task cannot change and says why once', async () => {
    await world.seed({
      id: ID,
      title: 'Busy',
      status: 'running',
      overrides: { machine: 'laptop', directoryId: DIRECTORY_REPO, lane: 'main' },
    });
    openTask();

    expect(
      await screen.findByText(/^Project, Running on, Lane: Locked while the task is running$/),
    ).toBeInTheDocument();
    for (const name of [/^Project/, /^Runs on/, /^Lane/]) {
      expect(screen.queryByRole('combobox', { name })).toBeNull();
    }
    const settings = screen.getByRole('complementary', { name: 'Details' });
    const locked = within(settings).getAllByTitle('Locked while the task is running');
    expect(locked.map((value) => value.textContent)).toEqual([
      'Home',
      'laptop',
      'Any lane · running in main',
    ]);
    expect(await within(settings).findByTitle('/work/repo')).toBeInTheDocument();
    expect(within(settings).getByText('model, effort: next run')).toBeInTheDocument();
  });

  it('[web-519] a waiting task shows where it runs as text with its folder', async () => {
    await world.seed({
      id: ID,
      title: 'Parked',
      status: 'waiting',
      overrides: { machine: 'laptop', directoryId: DIRECTORY_REPO },
    });
    openTask();

    const settings = await screen.findByRole('complementary', { name: 'Details' });
    expect(within(settings).queryByRole('combobox', { name: /^Runs on/ })).toBeNull();
    expect(within(settings).getByText('Runs on')).toBeInTheDocument();
    expect(await within(settings).findByTitle('/work/repo')).toBeInTheDocument();
  });

  it('[web-522] the conversation column is named for what it shows', async () => {
    world.features = ['transcripts'];
    await world.seed({ id: ID, title: 'Named', status: 'needs-me' });
    await world.seedRun(ID, 'run-first-0001', []);
    const { user } = openTask();

    expect(await screen.findByRole('region', { name: 'Conversation' })).toHaveAttribute(
      'tabindex',
      '0',
    );
    await user.click(screen.getByRole('link', { name: /^Runs/ }));

    expect(await screen.findByRole('region', { name: 'Runs' })).toHaveAttribute('tabindex', '0');
    expect(screen.getAllByRole('region', { name: 'Runs' })).toHaveLength(1);
  });

  it.each([
    ['the folder', DIRECTORY_REPO, 'last run on laptop · /work/repo'],
    ['no folder when it is gone', '99999999-9999-4999-8999-999999999999', 'last run on laptop'],
  ])('[web-637] says where the last run was, with %s', async (_name, directoryId, text) => {
    world.features = [...world.features, 'run-directory'];
    await world.seed({ id: ID, title: 'Anywhere', status: 'needs-me' });
    await world.seedRun(ID, 'run-first-0001', [], undefined, directoryId);
    openTask();

    const details = await screen.findByRole('complementary', { name: 'Details' });
    const line = await within(details).findByText(/^last run on laptop/);
    await waitFor(() => expect(line.textContent).toBe(text));
  });

  it('[web-636] says under a failed run why it failed', async () => {
    await world.seed({ id: ID, title: 'Broken', status: 'needs-me' });
    await world.seedRun(ID, 'run-first-0001', []);
    await world.seedNotes(ID, [
      { id: 'n1', author: 'system', kind: 'event', body: 'No directory on this machine. Add one.' },
    ]);
    openTask();

    const details = await screen.findByRole('complementary', { name: 'Details' });
    expect(await within(details).findByRole('link', { name: /^Run 1 laptop/ })).toHaveTextContent(
      'Failed: No directory on this machine.',
    );
  });

  it('[web-636] says once that a run failed', async () => {
    await world.seed({ id: ID, title: 'Broken', status: 'needs-me' });
    await world.seedRun(ID, 'run-first-0001', []);
    await world.seedNotes(ID, [
      { id: 'n1', author: 'system', kind: 'event', body: 'Run failed: no disk space.' },
    ]);
    openTask();

    const details = await screen.findByRole('complementary', { name: 'Details' });
    expect(await within(details).findByText('Failed: no disk space.')).toBeInTheDocument();
  });

  it('[web-521] names the task it was forked from and links every run', async () => {
    await world.seed({ id: 'source', title: 'The source', status: 'done' });
    await world.seed({
      id: ID,
      title: 'Forked',
      status: 'needs-me',
      overrides: { forkOf: 'source' },
    });
    await world.seedRun(ID, 'run-first-0001', []);
    await world.seedRun(ID, 'run-second-0002', []);
    const { user } = openTask();

    const relations = await screen.findByRole('region', { name: 'Relations' });
    expect(await within(relations).findByRole('link', { name: 'The source' })).toHaveAttribute(
      'href',
      '/tasks/source',
    );
    const details = screen.getByRole('complementary', { name: 'Details' });
    expect(await within(details).findByRole('link', { name: /^Run 1 laptop/ })).toBeInTheDocument();
    await user.click(within(details).getByRole('link', { name: /^Run 2/ }));

    expect(await screen.findByRole('region', { name: 'Runs' })).toBeInTheDocument();
  });
});

describe('runs tab', () => {
  const textEvent = (seq: number, text: string) => ({
    seq,
    kind: 'text' as const,
    data: { type: 'text', text },
  });

  it('[web-059] lists runs and shows text, a tool call with output on demand and a subagent', async () => {
    await world.seed({ id: ID, title: 'Transcribed', status: 'needs-me' });
    await world.seedRun(ID, 'run-first-0001', [textEvent(0, 'First run answer')]);
    await world.seedRun(ID, 'run-second-0002', [
      textEvent(0, 'done'),
      { seq: 1, kind: 'tool_use', data: { id: 'tu1', name: 'Read', input: {} } },
      { seq: 2, kind: 'tool_result', data: { toolUseId: 'tu1' }, output: 'Read output' },
      {
        seq: 3,
        kind: 'tool_use',
        data: {
          id: 'tu2',
          name: 'Task',
          input: { description: 'stub work', subagent_type: 'reviewer' },
        },
      },
      { seq: 4, kind: 'text', data: { type: 'text', text: 'subagent work' }, parent: 'tu2' },
      { seq: 5, kind: 'tool_result', data: { toolUseId: 'tu2' }, output: 'subagent finished' },
      { seq: 6, kind: 'thinking', data: { type: 'thinking', thinking: 'Considering the badge' } },
    ]);
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Transcribed' });

    await chooseTaskMenuItem(user, 'Transcript');
    const drawer = await screen.findByRole('region', { name: 'Runs' });
    const list = await within(drawer).findByRole('list', { name: 'Recorded runs' });
    const runs = within(list).getAllByRole('listitem');
    expect(runs).toHaveLength(2);

    expect(await within(drawer).findByText('done')).toBeInTheDocument();
    expect(within(drawer).getByText('Considering the badge')).toBeInTheDocument();
    const toolCall = within(drawer).getByRole('button', { name: /Read/ });
    expect(within(drawer).queryByText('Read output')).not.toBeInTheDocument();
    await user.click(toolCall);
    expect(within(drawer).queryByText('Read output')).not.toBeInTheDocument();
    await user.click(
      within(drawer).getByRole('button', { name: 'Output · 11 B · loads when opened' }),
    );
    expect(await within(drawer).findByText('Read output')).toBeInTheDocument();

    const subagent = within(drawer).getByRole('group', { name: 'Subagent: reviewer' });
    expect(within(subagent).getByText('subagent work')).toBeInTheDocument();

    await user.click(within(runs[0] as HTMLElement).getByRole('button'));
    expect(await within(drawer).findByText('First run answer')).toBeInTheDocument();
  });

  it('[web-059] opens on the newest run and lists the runs oldest first whatever order the server answers in', async () => {
    await world.seed({ id: ID, title: 'Newest first', status: 'needs-me' });
    await world.seedRun(
      ID,
      'run-newer-0002',
      [textEvent(0, 'Newer run answer')],
      isoAt(-minutes(5)),
    );
    await world.seedRun(ID, 'run-older-0001', [textEvent(0, 'Older run answer')], isoAt(-hours(2)));
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Newest first' });

    await chooseTaskMenuItem(user, 'Transcript');
    const drawer = await screen.findByRole('region', { name: 'Runs' });
    expect(await within(drawer).findByText('Newer run answer')).toBeInTheDocument();
    const runs = within(within(drawer).getByRole('list', { name: 'Recorded runs' })).getAllByRole(
      'listitem',
    );
    await user.click(within(runs[0] as HTMLElement).getByRole('button'));
    expect(await within(drawer).findByText('Older run answer')).toBeInTheDocument();
  });

  it.each([
    {
      name: 'stopped',
      stopped: true,
      minutesSilent: 1,
      sign: /This task is not running/,
      live: false,
    },
    { name: 'silent', stopped: false, minutesSilent: 10, sign: /offline, last seen/, live: true },
  ])(
    '[web-696] the runs of a running task on a $name machine show live marks: $live',
    async ({ stopped, minutesSilent, sign, live }) => {
      world.features = [...world.features, 'machine-presence', 'stopped-workers'];
      world.onlineWithinSeconds = 60;
      world.machines = [
        { name: 'mac', clientStatus: 'current', lastSeenAt: isoAt(-minutes(minutesSilent)) },
      ];
      if (stopped) world.stoppedWorkers = [{ name: 'mac', reason: 'crash', since: isoAt(0) }];
      await world.seed({
        id: ID,
        title: 'Busy',
        status: 'running',
        overrides: { machine: 'mac' },
      });
      await world.seedRun(ID, 'run-live-00001', [
        { seq: 0, kind: 'tool_use', data: { id: 'tu1', name: 'Grep', input: {} } },
      ]);
      openTask(ID, '?tab=runs');

      const tab = await screen.findByRole('list', { name: 'Recorded runs' });
      await screen.findByRole('button', { name: /Grep/ });
      expect((await screen.findAllByText(sign)).length).toBeGreaterThan(0);
      const link = screen.getByRole('link', { name: /Run 1/ });
      expect(within(tab).queryByText('live') !== null).toBe(live);
      expect(screen.queryByText('no result yet') !== null).toBe(live);
      expect(/\blive\b/.test(link.textContent ?? '')).toBe(live);
      expect(document.querySelector('.rumo-task-runs .rumo-live-dot') !== null).toBe(live);
    },
  );

  it('[web-696] a run still active after its machine stopped is polled and keeps its live marks', async () => {
    world.features = [...world.features, 'stopped-workers'];
    world.machines = [{ name: 'mac', clientStatus: 'current', lastSeenAt: isoAt(0) }];
    world.stoppedWorkers = [{ name: 'mac', reason: 'crash', since: isoAt(-minutes(5)) }];
    await world.seed({
      id: ID,
      title: 'Busy',
      status: 'running',
      overrides: { machine: 'mac', lastActiveAt: isoAt(-minutes(1)) },
    });
    await world.seedRun(ID, 'run-live-00001', [
      { seq: 0, kind: 'tool_use', data: { id: 'tu1', name: 'Grep', input: {} } },
    ]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    openTask(ID, '?tab=runs');

    const tab = await screen.findByRole('list', { name: 'Recorded runs' });
    await screen.findByRole('button', { name: /Grep/ });
    expect((await screen.findAllByText(/mac is stopped/)).length).toBeGreaterThan(0);
    await world.addEvents(ID, 'run-live-00001', [textEvent(1, 'Later')]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_MS + 100);
    });

    expect(await screen.findByText('Later')).toBeInTheDocument();
    expect(within(tab).getByText('live')).toBeInTheDocument();
    expect(screen.getByText('no result yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Run 1/ })).toHaveTextContent(/live/);
    expect(screen.queryByText(/This task is not running/)).toBeNull();
  });

  it('[web-059] matches a result to its tool call by order when the events carry no ids', async () => {
    await world.seed({ id: ID, title: 'Plain ids', status: 'needs-me' });
    await world.seedRun(ID, 'run-plain-0001', [
      { seq: 0, kind: 'tool_use', data: { name: 'Grep', input: { pattern: 'x' } } },
      { seq: 1, kind: 'tool_result', data: {}, output: 'Grep output' },
    ]);
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Plain ids' });

    await chooseTaskMenuItem(user, 'Transcript');
    const drawer = await screen.findByRole('region', { name: 'Runs' });
    await user.click(await within(drawer).findByRole('button', { name: /Grep/ }));
    await user.click(within(drawer).getByRole('button', { name: /^Output/ }));

    expect(await within(drawer).findByText('Grep output')).toBeInTheDocument();
  });

  it('[web-059] while a run is live new events appear without reopening the tab', async () => {
    await world.seed({ id: ID, title: 'Live run', status: 'running' });
    await world.seedRun(ID, 'run-live-00001', [textEvent(0, 'Started')]);
    world.eventsStatus = 503;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    openTask();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await screen.findByRole('heading', { name: 'Live run' });

    await chooseTaskMenuItem(user, 'Transcript');
    const drawer = await screen.findByRole('region', { name: 'Runs' });
    expect(await within(drawer).findByText('Started')).toBeInTheDocument();
    expect(within(drawer).queryByText('Later')).not.toBeInTheDocument();

    await world.addEvents(ID, 'run-live-00001', [textEvent(1, 'Later')]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TRANSCRIPT_POLL_MS + 100);
    });

    expect(await within(drawer).findByText('Later')).toBeInTheDocument();
    const afterRequests = world.requests.filter((request) => request.includes('afterSeq=0'));
    expect(afterRequests.length).toBeGreaterThan(0);
  });

  it('[web-059] a server without transcripts offers no Transcript item', async () => {
    world.features = [];
    await world.seed({ id: ID, title: 'No transcripts', status: 'todo' });
    const { user } = openTask();

    await screen.findByRole('heading', { name: 'No transcripts' });
    expect(await taskMenuItems(user)).not.toContain('Transcript');
  });

  it('[web-059] never writes decrypted transcript content to web storage', async () => {
    await world.seed({ id: ID, title: 'Private run', status: 'needs-me' });
    await world.seedRun(ID, 'run-secret-0001', [textEvent(0, 'Secret transcript text')]);
    const { user } = openTask();
    await screen.findByRole('heading', { name: 'Private run' });

    await chooseTaskMenuItem(user, 'Transcript');
    await screen.findByText('Secret transcript text');
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toMatch(/Secret/);
  });
});
