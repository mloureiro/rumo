import { QueryClient } from '@tanstack/react-query';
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

// New task repeats the reason beside its button, so the line above the page is asked for by itself.
const inBanner = { selector: '.rumo-connection-text' };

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
      'the latest of a browser client ahead of the server',
      updateState({ installedWeb: '0.0.4' }),
      'You have the latest version',
      /Server 0\.0\.1 · Browser client 0\.0\.4 · Checked 1 h ago/,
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
      /You have 0\.0\.1 · Today at .+ · Checked 1 h ago$/,
      ['Check now', 'Try again'],
    ],
    [
      'a version that did not work',
      updateState({
        latest: { server: '0.0.2', web: null },
        result: updateResult({ outcome: 'went-back', reason: 'it did not report' }),
      }),
      'Version 0.0.2 did not work',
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
  ])('[web-680] shows %s', async (_name, state, title, line, expected) => {
    world.update = state;
    render();
    const first = await card(title);
    expect(first.getByText(line)).toBeInTheDocument();
    expect(buttons(first)).toEqual(expected);
  });

  it('[web-680] says when it last looked at the server on the line of a queued update, once', async () => {
    world.update = updateState({ job: updateJob({ waitingFor: ['task-a'] }) });
    render();
    const first = await card('Version 0.0.2 waits for 1 task');
    expect(
      first.getByText(/^You have 0\.0\.1 · Waiting since .+ · Checked 1 h ago$/),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Checked 1 h ago/)).toHaveLength(1);
  });

  it('[web-680] says why it cannot update and that nothing changed when a download failed', async () => {
    world.update = updateState({
      result: updateResult({ outcome: 'failed', reason: 'the checksum does not match' }),
      blocked: { code: 'folder', message: 'move Rumo Server to Applications', stops: 'all' },
    });
    render();
    const first = await card('Version 0.0.2 was not installed');
    expect(first.getByRole('alert')).toHaveTextContent(
      'The checksum does not match. Nothing was changed.',
    );
    expect(
      first.getByText(
        /^Move Rumo Server to Applications\. On the Mac, quit Rumo Server, move it to/,
      ),
    ).toBeInTheDocument();
  });

  it('[web-680] queues an update behind the running tasks, naming them by title', async () => {
    await running('task-a', 'Import the suppliers');
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    expect(await first.findByRole('link', { name: 'Import the suppliers' })).toBeInTheDocument();
    expect(first.getByText(/1 task is running on this Mac/)).toBeInTheDocument();
    expect(first.getByText(/turn on May act as me for this Mac/)).toBeInTheDocument();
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

  it('[web-682] asks before cutting a running task, and only then', async () => {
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

  it('[web-682] updates at once, with no question, when no task runs', async () => {
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    await user.click(first.getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(world.asked).toEqual(['start {"when":"idle"}']));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[web-682] asks before going back', async () => {
    world.update = updateState({ result: updateResult(), canGoBack: '0.0.1' });
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'Go back to 0.0.1' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Go back to 0.0.1?' }));
    expect(world.asked).toEqual([]);
    await user.click(dialog.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(world.asked).toEqual(['back {}']));
  });

  it('[web-680] shows a refusal in the words of the server', async () => {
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

  it('[web-681] reads the state again when a start gets a 503, and shows the job it finds', async () => {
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

  it('[web-686] keeps a neutral text for values this page does not know', async () => {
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

describe('Settings › Updates, the browser client', () => {
  const onlyWeb = { installedWeb: '0.0.1', latest: { server: null, web: '0.0.4' } };
  const LATER = 'A new browser client comes with the next server update.';

  it.each([
    [
      'only the browser client is newer',
      onlyWeb,
      'Version 0.0.4 of the browser client is ready',
      ['Check now', 'Update browser client'],
      false,
    ],
    [
      'only the server is newer',
      { latest: { server: '0.0.3', web: null } },
      'Version 0.0.3 is ready',
      ['Check now', 'Update'],
      false,
    ],
    [
      'both are newer',
      { latest: { server: '0.0.3', web: '0.0.4' } },
      'Version 0.0.3 is ready',
      ['Check now', 'Update'],
      false,
    ],
    [
      'the browser client comes with a server update',
      { latest: { server: null, web: '0.0.4', webWithServer: true } },
      'You have the latest version',
      ['Check now'],
      true,
    ],
  ])('[web-717] when %s offers that and no more', async (_name, over, title, expected, later) => {
    world.update = updateState(over);
    render();
    const first = await card(title);
    expect(buttons(first)).toEqual(expected);
    expect(first.queryByText(LATER) !== null).toBe(later);
  });

  it('[web-717] updates it with no question, even on a server that cannot replace itself', async () => {
    await running('task-a', 'Import the suppliers');
    world.update = updateState({
      ...onlyWeb,
      blocked: { code: 'folder', message: 'move Rumo Server to Applications', stops: 'all' },
    });
    const { user } = render();
    const first = await card('Version 0.0.4 of the browser client is ready');
    expect(
      first.getByText(
        'The browser client is Rumo as you open it in a browser. Nothing restarts and no task stops. An open page changes when you reload it.',
      ),
    ).toBeInTheDocument();
    expect(first.queryByText(/Rumo Server to Applications/)).not.toBeInTheDocument();
    await user.click(first.getByRole('button', { name: 'Update browser client' }));
    await waitFor(() => expect(world.asked).toEqual(['start {"when":"idle"}']));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[web-718] shows its own steps, and no restart, also when the server is silent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({
      installedWeb: '0.0.1',
      job: updateJob({ kind: 'web', when: 'now', step: 'downloading', to: '0.0.4' }),
    });
    const server = silentServer({ check: world.check, fetch: world.fetch });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/settings/updates', check: server.check });
    const first = await card('Updating the browser client to version 0.0.4');
    expect(first.getAllByRole('listitem').map((step) => step.textContent)).toEqual([
      'Downloading and checking',
      'Replacing the browser client',
    ]);
    expect(buttons(first)).toEqual(['Cancel update']);
    expect(first.getByText('Nothing restarts and no task stops.')).toBeInTheDocument();

    await server.fallSilent();
    expect(screen.getByText(/is not answering\. Rumo retries/)).toBeInTheDocument();
    expect(screen.queryByText(/is updating|server restarts|is restarting/)).not.toBeInTheDocument();
  });

  it.each([
    ['takes it to the title when it was there', true],
    ['leaves it alone when it was elsewhere', false],
  ])('[web-720] when Cancel update goes away by itself, %s', async (_name, onCancel) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const job = updateJob({ kind: 'web', when: 'now', step: 'downloading', to: '0.0.4' });
    world.update = updateState({ installedWeb: '0.0.1', job });
    render();
    const first = await card('Updating the browser client to version 0.0.4');
    const elsewhere = screen.getAllByRole('link')[0]!;
    const focused = onCancel ? first.getByRole('button', { name: 'Cancel update' }) : elsewhere;
    act(() => focused.focus());

    world.update = updateState({ installedWeb: '0.0.1', job: { ...job, step: 'replacing' } });
    await advance(3_000);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Cancel update' })).not.toBeInTheDocument(),
    );
    const title = screen.getByRole('heading', {
      name: 'Updating the browser client to version 0.0.4',
    });
    expect(document.activeElement).toBe(onCancel ? title : elsewhere);
  });

  const ready = updateState({ auto: true, latest: { server: '0.0.2', web: null } });
  const failedTry = updateState({
    ...ready,
    result: updateResult({ outcome: 'failed', reason: 'offline' }),
    canGoBack: '0.0.0',
  });
  const installed = updateState({ auto: true, result: updateResult(), canGoBack: '0.0.1' });

  it.each([
    ['Check now', ready],
    ['Update', ready],
    ['Try again', failedTry],
    ['Go back to 0.0.0', failedTry],
    ['Go back to 0.0.1', installed],
  ])('[web-720] takes the focus to the title when a job takes %s away', async (name, state) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = state;
    render();
    const button = await screen.findByRole('button', { name });
    act(() => button.focus());

    world.update = updateState({ auto: true, job: updateJob({ by: 'auto', step: 'copying' }) });
    await advance(31_000);
    const title = await screen.findByRole('heading', { name: 'Updating to version 0.0.2' });
    expect(button).not.toBeInTheDocument();
    expect(title).toHaveFocus();
  });

  it('[web-720] leaves a focus that is elsewhere when a job takes the buttons away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = ready;
    render();
    await screen.findByRole('button', { name: 'Check now' });
    const elsewhere = screen.getByRole('switch', { name: 'Update by itself' });
    act(() => elsewhere.focus());

    world.update = updateState({ auto: true, job: updateJob({ by: 'auto', step: 'copying' }) });
    await advance(31_000);
    await screen.findByRole('heading', { name: 'Updating to version 0.0.2' });
    expect(elsewhere).toHaveFocus();
  });

  it('[web-719] says what was updated and goes it back with nothing restarting', async () => {
    world.update = updateState({
      installedWeb: '0.0.4',
      result: updateResult({ kind: 'web', from: '0.0.1', to: '0.0.4' }),
      canGoBackWeb: '0.0.1',
      canGoBack: '0.0.0',
    });
    const { user } = render();
    const last = await card('Updated the browser client from 0.0.1 to 0.0.4');
    expect(last.getByText(/No task was stopped/)).toBeInTheDocument();
    expect(buttons(last)).toEqual(['Go back to 0.0.1']);
    await user.click(last.getByRole('button', { name: 'Go back to 0.0.1' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Go back to browser client 0.0.1?' }),
    );
    expect(
      dialog.getByText(
        'Nothing restarts and no task stops. An open page changes when you reload it.',
      ),
    ).toBeInTheDocument();
    world.update = updateState({
      installedWeb: '0.0.1',
      result: updateResult({ kind: 'web', from: '0.0.4', to: '0.0.1', back: true }),
      canGoBack: '0.0.0',
    });
    await user.click(dialog.getByRole('button', { name: 'Go back' }));
    const after = await card('Went back to version 0.0.1 of the browser client');
    expect(buttons(after)).toEqual(['Go back to server 0.0.0']);
    expect(world.asked).toEqual(['back {}']);
  });

  it('[web-719] shows one that failed, though the server has the same number', async () => {
    world.update = updateState({
      installed: '0.0.4',
      installedWeb: '0.0.1',
      latest: { server: null, web: '0.0.4' },
      result: updateResult({
        kind: 'web',
        outcome: 'failed',
        from: '0.0.1',
        to: '0.0.4',
        reason: 'the checksum does not match',
      }),
    });
    render();
    const first = await card('Version 0.0.4 of the browser client was not installed');
    expect(first.getByText(/You have 0\.0\.1/)).toBeInTheDocument();
    expect(buttons(first)).toEqual(['Check now', 'Try again']);
  });
});

describe('Settings › Updates, what a restart would cut', () => {
  const twoMachines = async () => {
    world.machines = [
      { name: 'laptop', clientStatus: 'current' },
      { name: 'desk', clientStatus: 'current' },
    ];
    await running('task-a', 'Import the suppliers');
    await world.seed({
      id: 'task-b',
      title: 'Count the boxes',
      status: 'running',
      overrides: { machine: 'desk' },
    });
  };

  it('[web-682] gives no number when it cannot tell which tasks are on this Mac, and names them', async () => {
    await twoMachines();
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'Update now' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Update now?' }));
    expect(
      dialog.getByText(/^The tasks running on this Mac are paused and continue after/),
    ).toBeInTheDocument();
    expect(dialog.getByText('Running now, on all machines:')).toBeInTheDocument();
    const names = within(dialog.getByRole('list', { name: 'Running now, on all machines:' }));
    expect(names.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Import the suppliers on laptop',
      'Count the boxes on desk',
    ]);
  });

  it('[web-682] counts and lists only the tasks the server says run on this Mac', async () => {
    await twoMachines();
    world.update = updateState({ latest: { server: '0.0.2', web: null }, running: ['task-a'] });
    const { user } = render();
    const first = await card('Version 0.0.2 is ready');
    expect(first.getByText(/1 task is running on this Mac\./)).toBeInTheDocument();
    expect(await first.findByRole('link', { name: 'Import the suppliers' })).toBeInTheDocument();
    expect(first.queryByText('Count the boxes')).not.toBeInTheDocument();
    expect(first.queryByText(/Those on this Mac/)).not.toBeInTheDocument();
    await user.click(first.getByRole('button', { name: 'Update now' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Update now?' }));
    expect(dialog.getByText(/^1 running task is paused/)).toBeInTheDocument();
    expect(
      within(dialog.getByRole('list', { name: 'Tasks that are paused' }))
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['Import the suppliers']);
  });

  it('[web-682] counts the tasks the server says are on this Mac', async () => {
    await twoMachines();
    world.update = updateState({ job: updateJob({ waitingFor: ['task-a'] }) });
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: 'Update now' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Update now?' }));
    expect(dialog.getByText(/^1 running task is paused/)).toBeInTheDocument();
    const cut = within(dialog.getByRole('list', { name: 'Tasks that are paused' }));
    expect(cut.getAllByRole('listitem')).toHaveLength(1);
    expect(dialog.queryByText('Running now, on all machines:')).toBeNull();
  });

  it('[web-682] gives no number when going back with more than one machine', async () => {
    await twoMachines();
    world.update = updateState({ result: updateResult(), canGoBack: '0.0.1' });
    const { user } = render();
    await screen.findByRole('cell', { name: 'desk' }).catch(() => undefined);
    await user.click(await screen.findByRole('button', { name: 'Go back to 0.0.1' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Go back to 0.0.1?' }));
    expect(dialog.getByText(/The tasks running on this Mac are paused/)).toBeInTheDocument();
    expect(dialog.getByRole('list', { name: 'Running now, on all machines:' })).toBeInTheDocument();
  });

  it('[web-682] lists five tasks and counts the rest', async () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7]) await running(`task-${n}`, `Task ${n}`);
    world.update = updateState({ latest: { server: '0.0.2', web: null } });
    const { user } = render();
    await screen.findByRole('link', { name: 'Task 7' });
    await user.click(screen.getByRole('button', { name: 'Update now' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Update now?' }));
    expect(dialog.getAllByRole('listitem')).toHaveLength(5);
    expect(dialog.getByText('and 2 more')).toBeInTheDocument();
  });

  it.each([
    ['one machine', false, /^Pausing 1 task and copying the data$/],
    ['two machines', true, /^Pausing the tasks on this Mac and copying the data$/],
  ])('[web-680] names the running step with %s', async (_name, two, label) => {
    if (two) await twoMachines();
    else await running('task-a', 'Import the suppliers');
    world.update = updateState({ job: updateJob({ step: 'stopping', when: 'now' }) });
    render();
    await waitFor(() =>
      expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(label),
    );
    expect(screen.getByText('Downloaded and checked')).toBeInTheDocument();
  });

  it.each(['ready', 'queued'])(
    '[web-680] says nothing about a restart when the server cannot update, %s',
    async (kind) => {
      await running('task-a', 'Import the suppliers');
      world.update = updateState({
        latest: { server: '0.0.2', web: null },
        job: kind === 'queued' ? updateJob({ waitingFor: ['task-a'] }) : null,
        blocked: { code: 'folder', message: 'the folder /x cannot be written', stops: 'all' },
      });
      render();
      const first = await card(/^Version 0\.0\.2/);
      expect(first.getByText(/such as Applications in your home folder/)).toBeInTheDocument();
      expect(first.queryByText(/The server restarts\.|It installs when/)).toBeNull();
      expect(first.queryByRole('link')).toBeNull();
      expect(first.queryByText(/May act as me/)).toBeNull();
      expect(buttons(first)).toEqual(kind === 'queued' ? ['Cancel update'] : ['Check now']);
    },
  );
});

describe('Settings › Updates, going back and trust', () => {
  it('[web-687] offers to go back beside a later update that did not work', async () => {
    world.update = updateState({
      latest: { server: '0.0.2', web: null },
      result: updateResult({ outcome: 'failed', reason: 'offline' }),
      canGoBack: '0.0.0',
    });
    render();
    const first = await card('Version 0.0.2 was not installed');
    expect(buttons(first)).toEqual(['Check now', 'Go back to 0.0.0', 'Try again']);
  });

  it.each([
    ['after an update', 'updated', 1],
    ['after one that did not work', 'failed', 0],
  ] as const)('[web-687] says why it cannot go back only %s', async (_name, outcome, lines) => {
    world.update = updateState({
      installed: '0.0.2',
      result: updateResult({ outcome }),
      goBackRefused: 'version 0.0.1 cannot read the data as it is now',
    });
    render();
    await screen.findByRole('table', { name: 'Versions' });
    await card(/0\.0\.2/);
    expect(
      screen.queryAllByText(
        'Version 0.0.1 cannot read the data as it is now. The manual says how to go back by hand.',
      ),
    ).toHaveLength(lines);
    expect(screen.queryByRole('button', { name: /^Go back/ })).toBeNull();
  });

  it.each([
    ['signature', updateState({ trust: 'signature' }), 'Downloads are signed.'],
    ['checksum', updateState(), 'Downloads are checked by checksum, not signed.'],
    [
      'unknown',
      updateState({ trust: 'unknown' }),
      'This page does not know how downloads are checked.',
    ],
    [
      'a queued update',
      updateState({ job: updateJob({ waitingFor: ['task-a'] }) }),
      'Downloads are checked by checksum, not signed.',
    ],
  ])('[web-688] says which check the downloads get: %s', async (_name, state, line) => {
    world.update = state;
    render();
    expect(await screen.findByText(line)).toBeInTheDocument();
  });
});

describe('Settings › Updates, the versions of every part', () => {
  it('[web-689] lists the server app and the CLI of each machine that reports one', async () => {
    world.machines = [
      { name: 'laptop', clientStatus: 'current', clientVersion: '0.3.1' },
      { name: 'old', clientStatus: 'current', clientVersion: '0.1.0', revokedAt: isoAt(0) },
    ];
    world.update = updateState({ installed: '0.0.7' });
    render();
    const row = async (name: string) =>
      (await screen.findByRole('rowheader', { name })).closest('tr')!;
    expect(await row('Server app')).toHaveTextContent('0.0.7');
    expect(await row('CLI on laptop')).toHaveTextContent('0.3.1');
    expect(screen.queryByRole('rowheader', { name: 'CLI on old' })).toBeNull();
  });
});

describe('Settings › Updates, the last update', () => {
  it('[web-684] says which task did not come back and why, by its title', async () => {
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
  it('[web-683] shows another user the versions and no action', async () => {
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

  it('[web-683] says a server without the feature is updated where it is hosted', async () => {
    world.features = [];
    render();
    expect(
      await screen.findByText('This server is updated where it is hosted.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Versions' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Check now|^Update/ })).not.toBeInTheDocument();
    expect(world.reads).toBe(0);
  });

  it('[web-683] leads the old Versions address to Updates', async () => {
    const { router } = render('/settings/versions');
    expect(await screen.findByRole('heading', { level: 1, name: 'Updates' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/settings/updates');
  });
});

describe('Settings › Updates, through the restart', () => {
  it('[web-681] keeps the step while the server is silent, and says so after four minutes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ job: updateJob({ step: 'stopping', when: 'now' }) });
    const server = silentServer({ check: world.check, fetch: world.fetch });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/settings/updates', check: server.check });
    await card('Updating to version 0.0.2');

    // A long life of the tab is not a silence.
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await advance(3_000);
    await server.fallSilent();
    const current = () => screen.getByRole('listitem', { current: 'step' });
    expect(current()).toHaveTextContent('Starting version 0.0.2');
    expect(
      await screen.findByText('Rumo Server is updating. It comes back in a moment.', inBanner),
    ).toBeInTheDocument();
    expect(screen.queryByText(/could not be read/)).not.toBeInTheDocument();
    expect(screen.queryByText(/has not come back yet/)).not.toBeInTheDocument();

    vi.setSystemTime(Date.now() + 3 * 60_000);
    await advance(1_000);
    expect(screen.getByText(/is updating/, inBanner)).toBeInTheDocument();
    expect(screen.queryByText(/is not answering\. Rumo retries/)).not.toBeInTheDocument();

    vi.setSystemTime(Date.now() + 60_000);
    await advance(1_000);
    expect(screen.getByText(/has not come back yet/)).toBeInTheDocument();
    expect(screen.getByText(/is not answering\. Rumo retries/)).toBeInTheDocument();
    expect(screen.getByText(/^Last answer/)).toBeInTheDocument();
    expect(screen.queryByText(/is updating/)).not.toBeInTheDocument();

    world.update = updateState({ installed: '0.0.2', result: updateResult() });
    await server.answerAgain();
    await advance(3_000);
    expect(
      await screen.findByRole('heading', { name: 'Updated from 0.0.1 to 0.0.2' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/has not come back yet/)).not.toBeInTheDocument();
    expect(screen.queryByText(/is not answering|is updating/)).not.toBeInTheDocument();
  });

  it('[web-681] says the app is silent when the server answers and the update read does not', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ job: updateJob({ step: 'stopping', when: 'now' }) });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/settings/updates', check: world.check });
    await card('Updating to version 0.0.2');
    world.refusal = { status: 503, code: 'unavailable', message: 'the server app does not answer' };
    world.reading = false;
    await advance(5 * 60_000);
    expect(
      screen.getByText(/Rumo works, but the Rumo Server app on the Mac does not answer\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/has not come back yet/)).not.toBeInTheDocument();
  });

  it('[web-681] says the same in New task as in the line above the page', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ job: updateJob({ step: 'stopping', when: 'now' }) });
    const server = silentServer({ check: world.check, fetch: world.fetch });
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ path: '/', check: server.check });
    await waitFor(() => expect(world.reads).toBeGreaterThan(0));
    await user.click((await screen.findAllByRole('button', { name: /new task/i }))[0]!);
    await server.fallSilent();
    const dialog = within(screen.getByRole('dialog'));
    expect(
      dialog.getByText('Rumo Server is updating. It comes back in a moment.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/is not answering/)).not.toBeInTheDocument();
  });

  it.each([
    ['reads every 30 s while a task it waits for runs', true, 'idle', 1, 1],
    ['reads every 2 s once no task it waits for runs', false, 'idle', 10, 20],
    ['reads every 2 s for an update asked to start now', true, 'now', 10, 20],
  ] as const)('[web-731] %s', async (_name, runs, when, least, most) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    if (runs) await running('task-a', 'Import the suppliers');
    else await world.seed({ id: 'task-a', title: 'Import the suppliers', status: 'done' });
    world.update = updateState({ job: updateJob({ when, waitingFor: ['task-a'] }) });
    render();
    await card(/^(Version 0\.0\.2 waits|Updating to)/);
    // Only the card of a queued update lists the tasks by name.
    if (when === 'idle') await screen.findByRole('link', { name: 'Import the suppliers' });
    await advance(100);
    const before = world.reads;
    await advance(31_000);
    expect(world.reads - before).toBeGreaterThanOrEqual(least);
    expect(world.reads - before).toBeLessThanOrEqual(most);
  });

  it('[web-681] gives up at once on a tab that slept through the limit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ job: updateJob({ step: 'stopping', when: 'now' }) });
    const server = silentServer({ check: world.check, fetch: world.fetch });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/', check: server.check });
    // Only a job read before the silence is held.
    await waitFor(() => expect(world.reads).toBeGreaterThan(0));
    await advance(100);
    await server.fallSilent();
    expect(await screen.findByText(/is updating/, inBanner)).toBeInTheDocument();

    // The wall clock moves and no timer fires, as while a Mac or a phone sleeps.
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await advance(1_000);
    expect(screen.getByText(/is not answering\. Rumo retries/)).toBeInTheDocument();
    expect(screen.queryByText(/is updating/)).not.toBeInTheDocument();
  });

  it('[web-681] says the read failed when no update is running', async () => {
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

describe('Settings › Updates, by itself', () => {
  const newer = { server: '0.0.2', web: null };
  const CHECKSUM = 'Downloads are checked by checksum, not signed.';
  const toggle = () => screen.findByRole('switch', { name: 'Update by itself' });
  const under = async () => within((await toggle()).closest('.rumo-settings-card') as HTMLElement);
  const idle = (switched: HTMLElement) =>
    waitFor(() => expect(switched).not.toHaveAttribute('aria-busy', 'true'));

  it('[web-721] turns on and off on change, with the line about the downloads under it', async () => {
    world.update = updateState({ auto: false });
    const { user } = render();
    const switched = await toggle();
    expect(switched).not.toBeChecked();
    expect(
      (await under()).getByText(
        'A new version of the server waits until no task is running on this Mac, then installs. Tasks keep starting while it waits. A new browser client installs at once: nothing restarts and no task stops.',
      ),
    ).toBeInTheDocument();
    expect((await under()).getByText(CHECKSUM)).toBeInTheDocument();
    expect(screen.getAllByText(CHECKSUM)).toHaveLength(1);

    world.update = updateState({ auto: true });
    await user.click(switched);
    await idle(switched);
    expect(switched).toBeChecked();
    expect(switched).toHaveFocus();
    world.update = updateState({ auto: false });
    await user.keyboard(' ');
    await waitFor(() => expect(switched).not.toBeChecked());
    expect(world.asked).toEqual(['auto {"on":true}', 'auto {"on":false}']);
  });

  it('[web-721] has no switch on a server app without one', async () => {
    world.update = updateState({ auto: null });
    render();
    expect(await screen.findByText(CHECKSUM)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('[web-722] shows that it is working, and a read in between does not flip it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ auto: false });
    let answer: () => void = () => undefined;
    const plain = world.fetch.getMockImplementation()!;
    world.fetch.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/update/auto'))
        await new Promise<void>((resolve) => (answer = resolve));
      return plain(input, init);
    });
    const { user } = render();
    const switched = await toggle();
    await user.click(switched);
    expect(switched).toBeChecked();
    expect(switched).toHaveAttribute('aria-busy', 'true');

    const reads = world.reads;
    await advance(31_000);
    expect(world.reads).toBeGreaterThan(reads);
    expect(switched).toBeChecked();

    world.update = updateState({ auto: true });
    await act(async () => answer());
    await idle(switched);
    expect(switched).toBeChecked();
  });

  it('[web-723] goes back with the reason when the server refuses', async () => {
    world.update = updateState({ auto: false });
    world.refusal = {
      status: 409,
      code: 'update-job-running',
      message: 'an update is being installed',
    };
    const { user } = render();
    await user.click(await toggle());
    expect(await (await under()).findByRole('alert')).toHaveTextContent(
      'An update is being installed.',
    );
    expect(await toggle()).not.toBeChecked();
  });

  it('[web-724] shows a switch turned on elsewhere at the next read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ auto: false });
    render();
    const switched = await toggle();
    world.update = updateState({ auto: true });
    await advance(31_000);
    await waitFor(() => expect(switched).toBeChecked());
  });

  const blocked = (code: string, message = 'the words of the server') => ({
    code,
    message,
    stops: 'auto' as const,
  });
  const KEYCHAIN = "macOS would ask for permission to read the worker's keys.";
  const APP_MANAGEMENT =
    'macOS does not let Rumo Server replace itself yet. On the Mac, open System Settings, Privacy & Security, App Management, and turn on Rumo Server.';
  const FIRST = 'The first update needs you at the Mac, because macOS may ask for permission.';
  const PAUSED = 'The last update of the server did not work, so newer versions wait for you.';

  it.each([
    [
      'the Keychain',
      blocked('keychain'),
      `${KEYCHAIN} Press Update once while you are at the Mac, and choose Always Allow.`,
    ],
    [
      'App Management',
      blocked('app-management'),
      `${APP_MANAGEMENT} Then press Update once: turning it on is not enough.`,
    ],
    [
      'a first update',
      blocked('first-by-hand'),
      `${FIRST} Press Update once while you are there. After that it updates by itself.`,
    ],
    [
      'the disk',
      blocked('disk', 'not enough free disk: 1700 MB needed, 300 MB free'),
      'Not enough free disk: 1700 MB needed, 300 MB free. Free some space on the Mac. It then installs after the next check.',
    ],
    [
      'a new permission',
      blocked('needs-keychain'),
      "Version 0.0.2 needs you at the Mac: macOS asks for permission to read the worker's keys. Press Update while you are there, and choose Always Allow.",
    ],
    [
      'a try that did not work',
      blocked('tried'),
      'The update to 0.0.2 did not work, so it is not tried again by itself. A newer version installs by itself.',
    ],
    [
      'a cancelled one',
      blocked('cancelled'),
      'You cancelled the update to 0.0.2. A newer version installs by itself.',
    ],
    [
      'a version that did not work',
      blocked('went-back'),
      `${PAUSED} Press Update while you can watch it, or turn this off and on again.`,
    ],
    ['a reason this page does not know', blocked('new-one', 'macOS said no'), 'macOS said no.'],
  ])('[web-725] says under the switch what to do about %s', async (_name, reason, text) => {
    world.update = updateState({ auto: true, latest: newer, blocked: reason });
    render();
    expect((await under()).getByText(text)).toBeInTheDocument();
  });

  it.each([
    [
      'the Keychain',
      'keychain',
      `${KEYCHAIN} When the next version is ready, update once by hand while you are at the Mac, and choose Always Allow.`,
    ],
    [
      'App Management',
      'app-management',
      `${APP_MANAGEMENT} When the next version is ready, update once by hand: turning it on is not enough.`,
    ],
    [
      'a first update',
      'first-by-hand',
      `${FIRST} When the next version is ready, update once by hand. After that it updates by itself.`,
    ],
    [
      'a version that did not work',
      'went-back',
      `${PAUSED} When the next version is ready, update once by hand, or turn this off and on again.`,
    ],
  ])(
    '[web-732] names no button about %s when no server version is on offer',
    async (_name, code, text) => {
      // A newer browser client is not the server on offer.
      world.update = updateState({
        auto: true,
        latest: { server: null, web: '0.0.4' },
        blocked: blocked(code),
      });
      render();
      expect((await under()).getByText(text)).toBeInTheDocument();
    },
  );

  const notInstalled = (over = {}) =>
    updateResult({ outcome: 'failed', reason: 'refused', ...over });
  const AGAIN = 'Version 0.0.2 is tried again after the next check.';
  const HELD = 'Version 0.0.2 is not tried again by itself. A newer version installs by itself.';

  it.each([
    [
      'a cancelled update',
      { blocked: blocked('cancelled') },
      /^You cancelled the update/,
      false,
      true,
    ],
    [
      'a try that did not work',
      { blocked: blocked('tried') },
      /^The update to 0\.0\.2/,
      false,
      true,
    ],
    ['a version that is tried again', { result: notInstalled() }, AGAIN, false, false],
    ['a version that is held', { held: ['0.0.2'], result: notInstalled() }, HELD, false, true],
    [
      'what he has to do something about',
      { blocked: blocked('keychain') },
      /^macOS would/,
      true,
      false,
    ],
    [
      'updating paused by a version that went back',
      {
        held: ['0.0.2'],
        result: notInstalled({ outcome: 'went-back' }),
        blocked: blocked('went-back'),
      },
      /^The last update of the server did not work/,
      true,
      false,
    ],
  ])('[web-733] speaks of %s under the switch', async (_name, over, text, warns, promises) => {
    world.update = updateState({ auto: true, latest: newer, ...over });
    render();
    expect((await under()).getByText(text)).toBeInTheDocument();
    expect((await under()).queryByRole('status') !== null).toBe(warns);
    expect(screen.queryByText(/newer version installs by itself/) !== null).toBe(promises);
  });

  const ABOVE = 'It does not update by itself until you have done what the card above says.';

  it.each([
    ['a download that failed', { result: notInstalled() }, AGAIN],
    ['a version that did not start', { result: notInstalled({ outcome: 'went-back' }) }, AGAIN],
    [
      'a version that is held',
      { held: ['0.0.2'], result: notInstalled({ outcome: 'went-back' }) },
      HELD,
    ],
    [
      'App Management already said in the failed card',
      { result: notInstalled({ code: 'app-management' }), blocked: blocked('app-management') },
      ABOVE,
    ],
  ])('[web-734] says under the switch what follows %s', async (_name, over, text) => {
    world.update = updateState({ auto: true, latest: newer, ...over });
    render();
    await card(/^Version 0\.0\.2/);
    expect((await under()).getByText(text)).toBeInTheDocument();
    expect((await under()).queryByText(/App Management, and turn on/)).not.toBeInTheDocument();
  });

  it.each([
    ['the switch is off', { auto: false, result: notInstalled() }],
    ['an update is queued', { result: notInstalled(), job: updateJob({ waitingFor: ['task-a'] }) }],
    ['a newer version than the failed one is ready', { result: notInstalled({ to: '0.0.15' }) }],
    ['going back is what failed', { result: notInstalled({ back: true }) }],
    [
      'the failed version is not on offer any more',
      { latest: { server: null, web: null }, result: notInstalled() },
    ],
    ['he went back from the version that is ready', { held: ['0.0.2'] }],
  ])('[web-734] says nothing of a new try when %s', async (_name, over) => {
    world.update = updateState({ auto: true, latest: newer, ...over });
    render();
    await toggle();
    expect((await under()).queryByText(/tried again/)).not.toBeInTheDocument();
  });

  it.each([
    ['Update now', true, updateState({ auto: true, latest: newer })],
    [
      'Try again',
      false,
      updateState({
        auto: true,
        latest: newer,
        result: updateResult({ outcome: 'failed', reason: 'refused' }),
      }),
    ],
  ])('[web-725] names the button the card has: %s', async (button, busyMac, state) => {
    if (busyMac) await running('task-a', 'Fix the badge');
    world.update = { ...state, blocked: blocked('keychain') };
    render();
    await screen.findByRole('button', { name: button });
    expect((await under()).getByText(new RegExp(`Press ${button} once`))).toBeInTheDocument();
  });

  it.each([
    [
      'keeps it from a switch that is off',
      updateState({ auto: false, latest: newer, blocked: blocked('disk') }),
      0,
    ],
    [
      'shows it once when it stops every update',
      updateState({
        auto: true,
        latest: newer,
        blocked: { code: 'no-app', message: 'the words of the server', stops: 'all' },
      }),
      1,
    ],
  ])('[web-726] a reason: %s', async (_name, state, times) => {
    world.update = state;
    render();
    await toggle();
    expect(screen.queryAllByText(/the words of the server/i)).toHaveLength(times);
  });

  it.each([
    [
      'the server',
      updateState({ latest: newer, held: ['0.0.2'] }),
      'You went back from this version.',
    ],
    [
      'the browser client, with the switch on',
      updateState({ auto: true, latest: { server: null, web: '0.0.4' }, heldWeb: ['0.0.4'] }),
      'You went back from this version, so it does not install by itself.',
    ],
  ])('[web-727] says that he went back from the version of %s', async (_name, state, line) => {
    world.update = state;
    render();
    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it.each([
    ['says what Cancel does with the switch on', true, null, 1],
    ['says nothing about it with the switch off', false, null, 0],
    ['says nothing about it while updating is paused', true, blocked('went-back'), 0],
  ])('[web-728] %s', async (_name, auto, reason, lines) => {
    world.update = updateState({
      auto,
      blocked: reason,
      job: updateJob({ by: 'owner', waitingFor: ['task-a'] }),
    });
    render();
    const first = await card('Version 0.0.2 waits for 1 task');
    expect(buttons(first)).toEqual(['Cancel update', 'Update now']);
    expect(
      first.queryAllByText('Cancel skips 0.0.2. A newer version still installs by itself.'),
    ).toHaveLength(lines);
  });

  it('[web-729] names the browser client on its way back under a server update', async () => {
    world.update = updateState({ result: updateResult(), canGoBackWeb: '0.0.0' });
    render();
    const last = await card('Updated from 0.0.1 to 0.0.2');
    expect(buttons(last)).toEqual(['Go back to browser client 0.0.0']);
  });

  it('[web-730] tells the owner on the board of an update by itself that went back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.update = updateState({ auto: true });
    render('/');
    await waitFor(() => expect(world.reads).toBeGreaterThan(0));
    world.update = updateState({ auto: true, result: updateResult({ outcome: 'went-back' }) });
    await advance(31_000);
    expect(
      await screen.findByText('The update to 0.0.2 did not work. The previous version is running.'),
    ).toBeInTheDocument();
  });
});

describe('the shell notices about updates', () => {
  const FAILED = 'The update to 0.0.2 did not work. The previous version is running.';

  const openShell = () => {
    const mounted = vi.spyOn(QueryClient.prototype, 'mount');
    const view = render('/');
    const client = mounted.mock.contexts.at(-1) as QueryClient;
    mounted.mockRestore();
    return { ...view, client };
  };

  const noticesReady = async (client: QueryClient) => {
    await waitFor(() => {
      const read = client
        .getQueryCache()
        .getAll()
        .filter((query) => query.state.data !== undefined)
        .map((query) => query.queryKey);
      expect(read.some((key) => key[0] === 'server-update')).toBe(true);
      expect(read.some((key) => key.at(-1) === 'settings-document')).toBe(true);
    });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  };

  it('[web-685] keeps a closed notice closed after a reload, and shows a new failure', async () => {
    world.update = updateState({ result: updateResult({ outcome: 'went-back' }) });
    const first = render('/');
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open updates' })).toHaveAttribute(
      'href',
      '/settings/updates',
    );
    await first.user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
    first.unmount();

    const again = openShell();
    await noticesReady(again.client);
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
    again.unmount();

    world.update = updateState({
      result: updateResult({ outcome: 'went-back', endedAt: isoAt(0) }),
    });
    render('/');
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
  });

  const STUCK = 'Version 0.0.2 is ready but cannot install by itself.';
  const stuck = (over: Parameters<typeof updateState>[0] = {}, code = 'keychain') =>
    updateState({
      auto: true,
      latest: { server: '0.0.2', web: null },
      blocked: { code, message: 'the words of the server', stops: 'auto' },
      ...over,
    });
  const failedThat = updateResult({ outcome: 'failed' });

  it.each([
    ['the Keychain', stuck()],
    ['a reason this page does not know', stuck({}, 'new-one')],
    [
      'a reason that stops every update',
      stuck({ blocked: { code: 'folder', message: 'no', stops: 'all' } }),
    ],
  ])('[web-735] tells the owner that a version cannot install: %s', async (_name, state) => {
    world.update = state;
    render('/');
    expect(await screen.findByText(STUCK)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open updates' })).toHaveAttribute(
      'href',
      '/settings/updates',
    );
  });

  it.each([
    ['the switch is off', stuck({ auto: false })],
    ['no server version is on offer', stuck({ latest: { server: null, web: '0.0.4' } })],
    ['there is a job', stuck({ job: updateJob({ waitingFor: ['task-a'] }) })],
    ['nothing blocks it', stuck({ blocked: null })],
    ['the try did not work', stuck({}, 'tried')],
    ['he cancelled it', stuck({}, 'cancelled')],
  ])('[web-735] says nothing of it when %s', async (_name, state) => {
    world.update = state;
    const { client } = openShell();
    await noticesReady(client);
    expect(screen.queryByText(/cannot install by itself/)).not.toBeInTheDocument();
  });

  it('[web-735] leaves a failure of that version to its own notice, also once dismissed', async () => {
    world.update = stuck({ result: failedThat });
    const { user } = render('/');
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(STUCK)).not.toBeInTheDocument();
    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
  });

  it.each([
    ['an older version', failedThat, 'keychain'],
    ['an older version that went back', updateResult({ outcome: 'went-back' }), 'went-back'],
  ])('[web-735] comes after the failure of %s', async (_name, result, code) => {
    world.update = stuck({ latest: { server: '0.0.3', web: null }, result }, code);
    const { user } = render('/');
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    expect(screen.queryByText(/cannot install by itself/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(
      await screen.findByText('Version 0.0.3 is ready but cannot install by itself.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
  });

  it('[web-736] keeps it dismissed for that reason until the installed version changes', async () => {
    const told = async (state: ReturnType<typeof updateState>) => {
      world.update = state;
      const view = render('/');
      expect(await screen.findByText(STUCK)).toBeInTheDocument();
      return view;
    };
    const untold = async (state: ReturnType<typeof updateState>) => {
      world.update = state;
      const view = openShell();
      await noticesReady(view.client);
      expect(screen.queryByText(/cannot install by itself/)).not.toBeInTheDocument();
      return view;
    };

    const first = await told(stuck());
    await first.user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(STUCK)).not.toBeInTheDocument();
    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
    first.unmount();

    const newerVersion = await untold(stuck({ latest: { server: '0.0.3', web: null } }));
    newerVersion.unmount();

    const otherReason = await told(stuck({}, 'disk'));
    await otherReason.user.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(world.documentWrites).toHaveLength(2));
    otherReason.unmount();

    const firstReason = await untold(stuck());
    firstReason.unmount();

    await told(stuck({ installed: '0.0.15' }));
  });

  it('[web-685] tells the owner that an update has waited for a day', async () => {
    world.update = updateState({
      job: updateJob({ by: 'auto', queuedAt: isoAt(-hours(25)), waitingFor: ['task-a'] }),
    });
    render('/');
    expect(
      await screen.findByText(
        'Version 0.0.2 has been waiting for a day. Tasks have been running all the time.',
      ),
    ).toBeInTheDocument();
  });
});
