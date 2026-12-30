import { createClientTaskRoute } from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HANDOFF_POLL_MS } from '../src/auth/HandoffWaiting.js';
import { CONNECT_TIMEOUT_MS } from '../src/servers/index.js';
import { fixedRegistry, json } from './fake-board.js';
import { OWNER_KEYS, frozenClock } from './board-world.js';
import { GOLDEN, KeyBoard, PAIR_CODE, TEST_KDF } from './key-board.js';
import { openSettings } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { alreadyUnlocked, renderApp, serverVersion, type RenderOptions } from './render.js';
import { openScope } from './scope.js';
import { advance, silentServer, wake } from './silent-server.js';
import { DIRECTORY_DOCS, DIRECTORY_REPO } from './task-world.js';
import { openTwoServers } from './two-servers.js';

const NOT_ANSWERING = 'localhost is not answering. Rumo retries on its own.';
const EPIC_LAUNCH = '55555555-5555-4555-8555-555555555551';
const HOME = { id: 'srv-1', name: 'Local', url: 'http://localhost/' };

let world: ProjectsWorld;

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'epics', 'transcripts', 'title-rules'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC_LAUNCH, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
  ];
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/repo', projectId: PROJECT_ALPHA },
    { id: DIRECTORY_DOCS, path: '/work/docs', projectId: PROJECT_ALPHA },
  ];
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: 't1', title: 'A queued task', status: 'todo' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const gate = (board: KeyBoard, options: Partial<RenderOptions> = {}) => {
  const server = silentServer({ fetch: board.fetch });
  vi.stubGlobal('fetch', board.fetch);
  const view = renderApp({
    check: 'real',
    inspectKeys: 'real',
    kdf: TEST_KDF,
    registry: fixedRegistry([HOME]),
    ...options,
  });
  return { ...view, server };
};

const endSessionInSilence = async (
  board: KeyBoard,
  server: ReturnType<typeof gate>['server'],
): Promise<void> => {
  await server.fallSilent();
  board.session = 'none';
  await server.answerAgain();
  await screen.findByRole('button', { name: 'Sign in with your browser' });
};

const signInAgain = async (
  board: KeyBoard,
  user: ReturnType<typeof renderApp>['user'],
): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'Sign in with your browser' }));
  await screen.findByRole('status', { name: 'Waiting for approval' });
  board.approve();
  await advance(HANDOFF_POLL_MS + 100);
};

const open = (path = '/', options: Partial<RenderOptions> = {}) => {
  const server = silentServer({ check: world.check, fetch: world.fetch });
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({ path, check: server.check, clock: frozenClock, ...options });
  return { ...view, server };
};

const banner = () => screen.queryByText(NOT_ANSWERING);
const header = () => screen.getByRole('button', { name: 'New task' });
const runsOn = (dialog: HTMLElement) =>
  within(dialog).getByRole('combobox', { name: /^Runs on: / });

const fillNewTask = async (user: ReturnType<typeof renderApp>['user']): Promise<HTMLElement> => {
  await user.click(await screen.findByRole('button', { name: 'New task' }));
  const dialog = await screen.findByRole('dialog', { name: 'New task' });
  const form = within(dialog);
  await waitFor(() => expect(runsOn(dialog)).toBeEnabled());
  await user.type(form.getByRole('textbox', { name: 'Prompt' }), 'Fix the badge');
  await user.type(form.getByRole('textbox', { name: /^Title/ }), 'Badge fix');
  await user.click(form.getByRole('button', { name: /^Project: / }));
  await user.click(await screen.findByRole('menuitem', { name: 'Alpha' }));
  await user.click(runsOn(dialog));
  await user.click(await screen.findByRole('option', { name: '/work/docs' }));
  await user.click(form.getByRole('combobox', { name: /^Priority: / }));
  await user.click(await screen.findByRole('option', { name: 'High' }));
  await user.click(form.getByRole('button', { name: 'More options' }));
  await user.click(await form.findByRole('combobox', { name: /^Epic: / }));
  await user.click(await screen.findByRole('option', { name: 'Launch' }));
  return dialog;
};

const expectFilled = (dialog: HTMLElement): void => {
  const form = within(dialog);
  expect(screen.getByRole('dialog', { name: 'New task' })).toBe(dialog);
  expect(form.getByRole('textbox', { name: 'Prompt' })).toHaveValue('Fix the badge');
  expect(form.getByRole('textbox', { name: /^Title/ })).toHaveValue('Badge fix');
  expect(form.getByRole('button', { name: /^Project: / })).toHaveAccessibleName('Project: Alpha');
  expect(runsOn(dialog)).toHaveAccessibleName('Runs on: laptop /work/docs');
  expect(form.getByRole('combobox', { name: /^Priority: / })).toHaveAccessibleName(
    'Priority: High',
  );
  expect(form.getByRole('combobox', { name: /^Epic: / })).toHaveAccessibleName('Epic: Launch');
};

describe('New task while its server is silent', () => {
  it('[web-628] keeps the dialog and every value through a failed probe, the silence and the recovery', async () => {
    let down = false;
    const probe: typeof world.check = async (server, transport) =>
      down ? { state: 'unreachable' } : world.check(server, transport);
    const server = silentServer({ check: probe, fetch: world.fetch });
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ check: server.check, clock: frozenClock });
    const dialog = await fillNewTask(user);

    down = true;
    wake();
    await advance(100);
    expect(banner()).toBeNull();
    down = false;

    await server.fallSilent();
    expect(banner()).toBeInTheDocument();
    await advance(60_000);
    expectFilled(dialog);

    await server.answerAgain();
    await waitFor(() => expect(banner()).toBeNull());
    expectFilled(dialog);
  });

  it('[web-628] keeps a create that has not answered waiting', async () => {
    const answer = world.fetch.getMockImplementation()!;
    world.fetch.mockImplementation(async (input, init) =>
      String(input).includes(createClientTaskRoute.path)
        ? new Promise<Response>(() => undefined)
        : answer(input, init),
    );
    const { user, server } = open();
    const dialog = await fillNewTask(user);
    const create = within(dialog).getByRole('button', { name: 'Create task' });
    await user.click(create);
    await waitFor(() => expect(create).toHaveAttribute('data-loading', 'true'));

    await server.fallSilent();

    expect(banner()).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'New task' })).toBe(dialog);
    expect(create).toHaveAttribute('data-loading', 'true');
  });
});

describe('what a silent server blocks', () => {
  it('[web-664] New task stays in the header, blocked and saying why, until the server answers', async () => {
    const { user, server } = open();
    await screen.findByText('A queued task');
    await server.fallSilent();

    expect(header()).toHaveAttribute('aria-disabled', 'true');
    expect(header()).toHaveAccessibleDescription(
      'localhost is not answering. New task works again when it answers.',
    );
    await user.click(header());
    await user.keyboard('c');
    expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull();

    await server.answerAgain();
    await waitFor(() => expect(header()).not.toHaveAttribute('aria-disabled'));
    await user.click(header());
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it.each([
    ['the board', '/'],
    ['the List', '/list'],
  ])(
    '[web-664] Move merged to Done on %s says why it is blocked and moves nothing',
    async (_name, path) => {
      await world.seed({
        id: 't2',
        title: 'Merged work',
        status: 'needs-me',
        overrides: {
          prs: [
            {
              id: 'p1',
              pr: await seal(await OWNER_KEYS, bindings.pr('p1'), 'https://example.test/pull/1'),
              state: 'merged',
            },
          ],
        },
      });
      const { user, server } = open(path);
      const move = await screen.findByRole('button', { name: 'Move merged to Done (1)' });
      await server.fallSilent();
      const sent = world.fetch.mock.calls.length;

      expect(move).toHaveAccessibleDescription(
        'localhost is not answering. Move merged to Done works again when it answers.',
      );
      await user.click(move);
      expect(
        world.fetch.mock.calls.slice(sent).filter(([, init]) => init?.method === 'POST'),
      ).toEqual([]);

      await server.answerAgain();
      await waitFor(() => expect(move).not.toHaveAttribute('aria-disabled'));
    },
  );

  it.each([
    ['the board', '/'],
    ['a task', '/tasks/t1'],
  ])('[web-665] %s says once that its server does not answer', async (_name, path) => {
    const { server } = open(path);
    await screen.findAllByText('A queued task');
    await server.fallSilent();
    await advance(60_000);

    expect(banner()).toBeInTheDocument();
    expect(screen.queryByText(/^Could not refresh/)).toBeNull();
    expect(screen.queryByTitle(/^Rumo last read the server at /)).toBeNull();
  });
});

describe('a row opened in the List', () => {
  it('[web-711] while its server does not answer says why, and loads at the first answer', async () => {
    await world.seed({ id: 't3', title: 'Needs a reply', status: 'needs-me' });
    const { user, server } = open('/list');
    const reply = await screen.findByRole('button', { name: 'Reply' });
    await server.fallSilent();

    await user.click(reply);

    const panel = await screen.findByRole('region', { name: 'Answer Needs a reply' });
    expect(panel).toHaveTextContent('localhost is not answering. This task loads when it answers.');
    await advance(60_000);
    expect(within(panel).queryAllByRole('alert')).toHaveLength(0);
    expect(panel.querySelector('.rumo-loading')).toBeNull();

    await server.answerAgain();
    expect(await within(panel).findByRole('textbox', { name: 'Reply' })).toBeInTheDocument();
    expect(panel).not.toHaveTextContent('is not answering');
  });
});

describe('an answer open in the List', () => {
  it('[web-665] adds no second notice while its server does not answer', async () => {
    await world.seed({ id: 't3', title: 'Needs a reply', status: 'needs-me' });
    const { user, server } = open('/list');
    await user.click(await screen.findByRole('button', { name: 'Reply' }));
    const panel = await screen.findByRole('region', { name: 'Answer Needs a reply' });
    await within(panel).findByRole('textbox');
    await server.fallSilent();
    await advance(60_000);

    expect(banner()).toBeInTheDocument();
    expect(panel).toBeInTheDocument();
    expect(screen.queryByText(/^Could not refresh/)).toBeNull();
  });
});

describe('a server that answers again', () => {
  it('[web-628] leaves the route and the header when the key check that follows fails', async () => {
    let failing = false;
    const inspect = vi.fn<typeof alreadyUnlocked>(async (input) => {
      if (failing) throw new TypeError('Failed to fetch');
      return alreadyUnlocked(input);
    });
    const { server, router } = open('/', { inspectKeys: inspect });
    const newTask = await screen.findByRole('button', { name: 'New task' });
    const heading = await screen.findByRole('heading', { name: 'Board' });
    await server.fallSilent();
    failing = true;
    const checks = inspect.mock.calls.length;

    await server.answerAgain();

    await waitFor(() => expect(inspect.mock.calls.length).toBeGreaterThan(checks));
    expect(banner()).toBeNull();
    expect(router.state.location.pathname).toBe('/');
    expect(header()).toBe(newTask);
    expect(screen.getByRole('heading', { name: 'Board' })).toBe(heading);
  });
});

describe('a session that ended while its server was silent', () => {
  it('[web-628] shows the sign-in page at the first answer', async () => {
    let ended = false;
    const server = silentServer({
      check: async (entry, transport) =>
        ended
          ? { state: 'signed-out', server: serverVersion({ session: 'none' }) }
          : world.check(entry, transport),
      fetch: world.fetch,
    });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ check: server.check, clock: frozenClock });
    await screen.findByText('A queued task');
    await server.fallSilent();
    ended = true;
    expect(screen.queryByRole('button', { name: 'Sign in with your browser' })).toBeNull();

    await server.answerAgain();

    expect(
      await screen.findByRole('button', { name: 'Sign in with your browser' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('A queued task')).toBeNull();
  });

  it('[web-628] asks the next account for its own key after Set up encryption', async () => {
    const board = new KeyBoard({ setup: null, session: 'valid' });
    const { user, server } = gate(board);
    await screen.findByLabelText('Confirm passphrase');

    await endSessionInSilence(board, server);
    board.owner = 'another-owner';
    board.setup = GOLDEN.setup;
    await signInAgain(board, user);

    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Confirm passphrase')).toBeNull();
  });

  it('[web-628] drops the keys of an unlocked page whose session ended', async () => {
    let failing = false;
    const board = new KeyBoard({ session: 'valid' });
    const { user, server } = gate(board, {
      inspectKeys: async (input) => {
        if (failing) throw new TypeError('Failed to fetch');
        return alreadyUnlocked(input);
      },
    });
    await screen.findByRole('button', { name: 'New task' });

    const answer = board.fetch.getMockImplementation() as typeof fetch;
    let onlyTheProbeAnswers = true;
    board.fetch.mockImplementation(async (input, init) => {
      if (onlyTheProbeAnswers && !String(input).endsWith('/api/version')) {
        throw new TypeError('Failed to fetch');
      }
      return answer(input, init);
    });
    await endSessionInSilence(board, server);
    onlyTheProbeAnswers = false;
    failing = true;
    await signInAgain(board, user);

    expect(await screen.findByText(/encryption key could not be checked/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Board' })).toBeNull();
  });
});

describe('proof that a server answers', () => {
  it('[web-627] is never called silent while its probes fail and a poll answers', async () => {
    world.eventsStatus = 500;
    const server = silentServer({ check: world.check });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ check: server.check, clock: frozenClock });
    await screen.findByText('A queued task');

    await server.fallSilent();
    for (let step = 0; step < 12; step += 1) {
      await advance(5_000);
      expect(banner()).toBeNull();
    }
  });

  it('[web-627] is never called silent while a quiet board reads and its probes time out', async () => {
    let slow = false;
    const check: typeof world.check = async (server, transport) => {
      if (!slow) return world.check(server, transport);
      await new Promise((resolve) => setTimeout(resolve, CONNECT_TIMEOUT_MS));
      return { state: 'timeout' };
    };
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ check, clock: frozenClock });
    await screen.findByText('A queued task');

    slow = true;
    wake();
    for (let second = 0; second < 60; second += 1) {
      await advance(1_000);
      expect(banner()).toBeNull();
    }
  });

  it.each([
    ['a data answer ends a silence without a probe', 200, false],
    ['a 502 to a data request does not end a silence', 502, true],
  ])('[web-627] %s', async (_name, status, silent) => {
    world.eventsStatus = 500;
    let data: number | null = null;
    const server = silentServer({ check: world.check });
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      if (data === null) return world.fetch(input, init);
      if (data === 0) throw new TypeError('Failed to fetch');
      return data === 200 ? world.fetch(input, init) : json(data, {});
    });
    renderApp({ check: server.check, clock: frozenClock });
    await screen.findByText('A queued task');
    data = 0;
    await server.fallSilent();
    expect(banner()).toBeInTheDocument();

    data = status;
    await advance(20_000);

    expect(banner() !== null).toBe(silent);
  });
});

describe('what stays on screen', () => {
  it('[web-628] keeps the task page, its Transcript tab and a typed reply', async () => {
    await world.seed({ id: 't2', title: 'Needs a reply', status: 'needs-me' });
    const { user, server } = open('/tasks/t2');
    const reply = await screen.findByRole('textbox', { name: 'Reply' });
    await user.type(reply, 'half typed');
    const views = () => screen.getByRole('navigation', { name: 'Task views' }).textContent;
    const before = views();

    await server.fallSilent();

    expect(screen.getByRole('textbox', { name: 'Reply' })).toBe(reply);
    expect(reply).toHaveValue('half typed');
    expect(views()).toBe(before);
    await user.click(screen.getByRole('button', { name: 'Task actions menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Transcript' })).toBeInTheDocument();
  });

  it('[web-628] keeps a title rule that is not saved, and the editor when its reload fails', async () => {
    await world.setDocument(
      'titles',
      JSON.stringify({ version: 1, rules: [{ pattern: '^one', labels: ['x'] }] }),
      2,
    );
    const { user, server } = open('/settings');
    await openSettings(user, 'Titles');
    await screen.findByLabelText('Pattern 1');
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    const added = await screen.findByLabelText('Pattern 2');
    await user.type(added, 'two');

    await server.fallSilent();
    expect(screen.getByLabelText('Pattern 2')).toBe(added);
    expect(added).toHaveValue('two');

    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    const confirm = await screen.findByRole('dialog', { name: 'Discard your changes?' });
    await user.click(within(confirm).getByRole('button', { name: 'Discard changes' }));
    await advance(60_000);

    expect(screen.getByLabelText('Pattern 1')).toHaveValue('^one');
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('[web-628] keeps the pick in Runs on when its folders cannot be read again', async () => {
    const { user, server } = open();
    const dialog = await fillNewTask(user);
    const reads = () =>
      world.fetch.mock.calls.filter(([input]) => String(input).includes('directories')).length;
    await server.fallSilent();
    const before = reads();

    await advance(70_000);

    expect(reads()).toBeGreaterThan(before);
    expect(runsOn(dialog)).toHaveAccessibleName('Runs on: laptop /work/docs');
    await user.click(runsOn(dialog));
    expect(await screen.findByRole('option', { name: '/work/repo' })).toBeInTheDocument();
  });

  it('[web-628] keeps the cards of a silent server among two, and names it in the scope menu', async () => {
    const view = await openTwoServers('/', { id: 'b1', title: 'On B', status: 'needs-me' });
    const server = silentServer({ check: view.b.check, fetch: view.b.fetch });
    vi.spyOn(view.b, 'check').mockImplementation(server.check);
    const card = await screen.findByText('On B');

    await server.fallSilent();

    expect(screen.getByText('On B')).toBe(card);
    const menu = await openScope(view.user);
    expect(
      within(menu).getByRole('button', { name: 'Server B, Not answering, retrying' }),
    ).toBeInTheDocument();
  });
});

describe('a gate screen while its server is silent', () => {
  const throughSilence = async (server: ReturnType<typeof gate>['server']): Promise<void> => {
    await server.fallSilent();
    expect(
      screen.getByText('Local is not answering. Rumo retries on its own.'),
    ).toBeInTheDocument();
    await server.answerAgain();
    await advance(1_000);
  };

  it('[web-628] keeps the recovery key that is shown once', async () => {
    const { user, server } = gate(new KeyBoard({ setup: null }));
    await user.type(await screen.findByLabelText('Passphrase'), GOLDEN.passphrase);
    await user.type(screen.getByLabelText('Confirm passphrase'), GOLDEN.passphrase);
    await user.click(screen.getByRole('checkbox', { name: /first time/i }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    const field = await screen.findByLabelText('Recovery key');

    await throughSilence(server);

    expect(screen.getByLabelText('Recovery key')).toBe(field);
  });

  it('[web-628] keeps a half-typed passphrase', async () => {
    const { user, server } = gate(new KeyBoard());
    const field = await screen.findByLabelText('Passphrase');
    await user.type(field, 'correct ho');

    await throughSilence(server);

    expect(screen.getByLabelText('Passphrase')).toBe(field);
    expect(field).toHaveValue('correct ho');
  });

  it('[web-627] asks once per check after the server has answered', async () => {
    const board = new KeyBoard();
    const { server } = gate(board);
    await screen.findByLabelText('Passphrase');
    const probes = () =>
      board.fetch.mock.calls.filter(([input]) => String(input).endsWith('/api/version')).length;
    const before = probes();

    await server.fallSilent();

    expect(probes() - before).toBe(5);
  });

  it('[web-628] keeps a pairing code', async () => {
    const { user, server } = gate(new KeyBoard({ signature: true }));
    const field = await screen.findByLabelText('Pairing code');
    await user.type(field, PAIR_CODE);
    expect(screen.getByText('Online')).toBeInTheDocument();
    await server.fallSilent();
    expect(screen.queryByText('Online')).toBeNull();

    await throughSilence(server);

    expect(screen.getByLabelText('Pairing code')).toBe(field);
    expect(field).toHaveValue(PAIR_CODE);
  });
});
