import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock, isoAt, hours } from './board-world.js';
import { renderApp } from './render.js';
import { advance, silentServer } from './silent-server.js';
import { UpdatesWorld, updateJob, updateResult, updateState } from './updates-world.js';

let world: UpdatesWorld;

const render = (path = '/settings/updates', check = world.check) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check, clock: frozenClock });
};

const running = async (id: string, title: string) => {
  await world.seed({ id, title, status: 'running', overrides: { machine: 'laptop' } });
};

const card = async (title: string | RegExp) => {
  const heading = await screen.findByRole('heading', { level: 2, name: title });
  return within(heading.closest('section') as HTMLElement);
};

const buttons = (within_: ReturnType<typeof within>): string[] =>
  within_.queryAllByRole('button').map((button: HTMLElement) => button.textContent ?? '');

beforeEach(() => {
  world = new UpdatesWorld();
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Settings › Updates, the first card', () => {
  it.each([
    [
      'the latest version',
      updateState(),
      'You have the latest version',
      /Version 0\.0\.1 · Checked 1 h ago/,
      ['Check now'],
    ],
    [
      'ready with no task',
      updateState({ latest: { server: '0.0.2', web: null } }),
      'Version 0.0.2 is ready',
      /You have 0\.0\.1 · Checked/,
      ['Check now', 'Update'],
    ],
    [
      'a check that failed',
      updateState({
        lastCheck: { at: isoAt(0), ok: false, reason: 'offline', goodAt: null },
      }),
      'You have the latest version',
      /Could not check\./,
      ['Check now'],
    ],
    [
      'an update being installed',
      updateState({ job: updateJob({ step: 'copying', when: 'now' }) }),
      'Updating to version 0.0.2',
      /The server is restarting/,
      [],
    ],
    [
      'a version not installed',
      updateState({
        latest: { server: '0.0.2', web: null },
        result: updateResult({ outcome: 'failed', reason: 'the checksum does not match' }),
      }),
      'Version 0.0.2 was not installed',
      /You have 0\.0\.1 · Today at/,
      ['Check now', 'Try again'],
    ],
    [
      'a version that did not start',
      updateState({
        latest: { server: '0.0.2', web: null },
        result: updateResult({ outcome: 'went-back', reason: 'it did not report' }),
      }),
      'Version 0.0.2 did not start',
      /You have 0\.0\.1/,
      ['Check now', 'Try again'],
    ],
    [
      'an update this server cannot take',
      updateState({
        latest: { server: '0.0.2', web: null },
        blocked: { code: 'folder', message: 'move Rumo Server to Applications', stops: 'all' },
      }),
      'Version 0.0.2 is ready',
      /You have 0\.0\.1/,
      ['Check now'],
    ],
  ])('[web-637] shows %s', async (_name, state, title, line, expected) => {
    world.update = state;
    render();
    const first = await card(title);
    expect(first.getByText(line)).toBeInTheDocument();
    expect(buttons(first)).toEqual(expected);
  });

  it('[web-637] says why it cannot update and that nothing changed when a download failed', async () => {
    world.update = updateState({
      result: updateResult({ outcome: 'failed', reason: 'the checksum does not match' }),
      blocked: { code: 'folder', message: 'move Rumo Server to Applications', stops: 'all' },
    });
    render();
    const first = await card('Version 0.0.2 was not installed');
    expect(first.getByRole('alert')).toHaveTextContent(
      'The checksum does not match. Nothing was changed.',
    );
    expect(first.getByText('Move Rumo Server to Applications.')).toBeInTheDocument();
  });

  it('[web-637] queues an update behind the running tasks, naming them by title', async () => {
    await running('task-a', 'Import the suppliers');
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    expect(await first.findByRole('link', { name: 'Import the suppliers' })).toBeInTheDocument();
    expect(first.getByText(/1 task is running on this Mac/)).toBeInTheDocument();
    expect(first.getByText(/may not act as you/)).toBeInTheDocument();
    expect(buttons(first)).toEqual(['Check now', 'Update now', 'Update when no task runs']);

    world.update = updateState({
      latest: { server: '0.0.2', web: null },
      job: updateJob({ waitingFor: ['task-a'] }),
    });
    await user.click(first.getByRole('button', { name: 'Update when no task runs' }));
    const queued = await card('Version 0.0.2 waits for 1 task');
    expect(world.asked).toEqual(['start {"when":"idle"}']);
    expect(queued.getByRole('link', { name: 'Import the suppliers' })).toBeInTheDocument();
    expect(buttons(queued)).toEqual(['Cancel update', 'Update now']);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Version 0.0.2 waits for 1 task' })).toHaveFocus(),
    );
  });

  it('[web-639] asks before cutting a running task, and only then', async () => {
    await running('task-a', 'Import the suppliers');
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    await first.findByRole('link', { name: 'Import the suppliers' });

    await user.click(first.getByRole('button', { name: 'Update now' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Update now?' }));
    expect(dialog.getByText(/1 running task is paused and continues/)).toBeInTheDocument();
    expect(world.asked).toEqual([]);
    await user.click(dialog.getByRole('button', { name: 'Update now' }));
    await waitFor(() => expect(world.asked).toEqual(['start {"when":"now"}']));
  });

  it('[web-639] updates at once, with no question, when no task runs', async () => {
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    await user.click(first.getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(world.asked).toEqual(['start {"when":"idle"}']));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[web-639] asks before going back', async () => {
    world.update = updateState({ result: updateResult(), canGoBack: '0.0.1' });
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'Go back to 0.0.1' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Go back to 0.0.1?' }));
    expect(world.asked).toEqual([]);
    await user.click(dialog.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(world.asked).toEqual(['back {}']));
  });

  it('[web-637] shows a refusal in the words of the server', async () => {
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    world.refusal = {
      status: 409,
      code: 'update-job-running',
      message: 'an update is already queued or running',
    };
    await user.click(first.getByRole('button', { name: 'Update' }));
    expect(await screen.findByText('an update is already queued or running')).toBeInTheDocument();
  });

  it('[web-638] reads the state again when a start gets a 503, and shows the job it finds', async () => {
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    world.update = updateState({ job: updateJob({ step: 'downloading' }) });
    world.refusal = {
      status: 503,
      code: 'unavailable',
      message: 'the server app does not answer: try again in a moment',
    };
    await user.click(first.getByRole('button', { name: 'Update' }));
    await card('Updating to version 0.0.2');
    expect(screen.queryByText(/does not answer: try again/)).not.toBeInTheDocument();
  });

  it('[web-643] keeps a neutral text for values this page does not know', async () => {
    world.update = updateState({
      job: updateJob({ step: 'unknown', when: 'unknown', kind: 'unknown' }),
      result: updateResult({
        outcome: 'unknown',
        tasks: [{ id: 'task-z', state: 'unknown' }],
      }),
    });
    render();
    await card('Updating to version 0.0.2');
    const last = await card(/ended in a way this page does not know/);
    expect(last.getByText('State not known')).toBeInTheDocument();
  });
});

describe('Settings › Updates, the last update', () => {
  it('[web-641] says which task did not come back and why, by its title', async () => {
    await world.seed({ id: 'task-a', title: 'Import the suppliers', status: 'todo' });
    world.update = updateState({
      result: updateResult({
        tasks: [
          { id: 'task-a', state: 'missing', continua: false, reason: 'grant it in Settings' },
          { id: 'task-gone', state: 'back', continua: false, reason: null },
        ],
      }),
    });
    render();
    const last = await card('Updated from 0.0.1 to 0.0.2');
    expect(last.getByText(/1 of 2 tasks did not come back/)).toBeInTheDocument();
    const rows = last.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(
      await within(rows[0]!).findByRole('link', { name: 'Import the suppliers' }),
    ).toHaveAttribute('href', '/tasks/task-a');
    expect(rows[0]).toHaveTextContent('grant it in Settings');
    expect(rows[0]).toHaveTextContent('Did not come back');
    expect(within(rows[1]!).getByRole('link', { name: 'task-gone' })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent('Came back');
  });
});

describe('Settings › Updates, who gets actions', () => {
  it('[web-640] shows another user the versions and no action', async () => {
    world.refusal = {
      status: 403,
      code: 'forbidden',
      message: 'only the owner of this server can update it',
    };
    render();
    expect(
      await screen.findByText('Only the owner of this server can update it.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Versions' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check now|^Update/ })).not.toBeInTheDocument();
  });

  it('[web-640] says a server without the feature is updated where it is hosted', async () => {
    world.features = [];
    render();
    expect(
      await screen.findByText('This server is updated where it is hosted.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Versions' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check now|^Update/ })).not.toBeInTheDocument();
    expect(world.reads).toBe(0);
  });

  it('[web-640] leads the old Versions address to Updates', async () => {
    const { router } = render('/settings/versions');
    expect(await screen.findByRole('heading', { level: 1, name: 'Updates' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/settings/updates');
  });
});

describe('Settings › Updates, through the restart', () => {
  it('[web-638] keeps the step while the server is silent, and says so after four minutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ job: updateJob({ step: 'stopping', when: 'now' }) });
    const server = silentServer({ check: world.check, fetch: world.fetch });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/settings/updates', check: server.check });
    await card('Updating to version 0.0.2');

    await server.fallSilent();
    const current = () => screen.getByRole('listitem', { current: 'step' });
    expect(current()).toHaveTextContent('Starting version 0.0.2');
    expect(
      await screen.findByText('Rumo Server is updating. It comes back in a moment.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/could not be read/)).not.toBeInTheDocument();
    expect(screen.queryByText(/has not come back yet/)).not.toBeInTheDocument();

    await advance(4 * 60_000);
    expect(screen.getByText(/has not come back yet/)).toBeInTheDocument();

    world.update = updateState({ installed: '0.0.2', result: updateResult() });
    await server.answerAgain();
    await advance(3_000);
    expect(
      await screen.findByRole('heading', { name: 'Updated from 0.0.1 to 0.0.2' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/has not come back yet/)).not.toBeInTheDocument();
  });

  it('[web-638] says the read failed when no update is running', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = silentServer({ check: world.check, fetch: world.fetch });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/settings/updates', check: server.check });
    await card('You have the latest version');

    await server.fallSilent();
    await advance(31_000);
    expect(screen.getByText('The state of the updates could not be read.')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'You have the latest version' }),
    ).toBeInTheDocument();
  });
});

describe('the shell notices about updates', () => {
  const FAILED = 'The update to 0.0.2 did not work. The previous version is running.';

  it('[web-642] keeps a closed notice closed after a reload, and shows a new failure', async () => {
    world.update = updateState({ result: updateResult({ outcome: 'went-back' }) });
    const first = render('/');
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open updates' })).toHaveAttribute(
      'href',
      '/settings/updates',
    );
    await first.user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
    first.unmount();

    const again = render('/');
    await waitFor(() => expect(world.reads).toBe(2));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    again.unmount();

    world.update = updateState({
      result: updateResult({ outcome: 'went-back', endedAt: isoAt(0) }),
    });
    render('/');
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
  });

  it('[web-642] tells the owner that an update has waited for a day', async () => {
    world.update = updateState({
      job: updateJob({ queuedAt: isoAt(-hours(25)), waitingFor: ['task-a'] }),
    });
    render('/');
    expect(
      await screen.findByText(
        'Version 0.0.2 has been waiting for a day. Tasks have been running all the time.',
      ),
    ).toBeInTheDocument();
  });
});
