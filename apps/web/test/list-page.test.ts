import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  doneClientTaskRoute,
  listClientTasksRoute,
  moveClientTaskRoute,
  setClosedClientTaskRoute,
  takeBackClientTaskRoute,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock, isoAt, minutes } from './board-world.js';
import { media } from './setup.js';
import { dragCard, settleAfterDrag } from './board-drag.js';
import { toastOf } from './page-helpers.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { openTwoServers } from './two-servers.js';

const GROUPS = [
  'Proposed by agents',
  'Backlog',
  'Todo',
  'Blocked',
  'Running',
  'Waiting',
  'Needs me',
  'Done',
  'Closed',
];

let world: PagesWorld;

const openList = (path = '/list') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const rowOf = (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole('listitem', { name });

const group = (name: string): Promise<HTMLElement> =>
  screen.findByRole('region', { name: new RegExp(`^${name}( \\d+)?$`) });

const chip = (name: string): HTMLElement =>
  within(screen.getByRole('group', { name: 'Filters' })).getByRole('button', {
    name: new RegExp(`^${name}( ?\\d+)?$`),
  });

const chips = (): Promise<HTMLElement> => screen.findByRole('group', { name: 'Filters' });

const pressedChips = (): (string | null)[] =>
  within(screen.getByRole('group', { name: 'Filters' }))
    .getAllByRole('button', { pressed: true })
    .map((button) => button.textContent);

const closedRequests = (): string[] =>
  world.taskLists.filter((query) => query.includes('closed=true'));

const shownGroups = (): string[] =>
  screen
    .getAllByRole('region')
    .map((region) => region.getAttribute('aria-label')?.replace(/ \d+$/, '') ?? '')
    .filter((name) => GROUPS.includes(name));

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['proposal-seen'];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the address and the chips', () => {
  it('[web-471] a chip puts its status in the address, chips add up and All clears them', async () => {
    const { user, router } = openList();
    await chips();

    await user.click(chip('Backlog'));
    expect(router.state.location.search).toBe('?status=backlog');
    expect(pressedChips()).toEqual(['Backlog']);

    await user.click(chip('Todo'));
    expect(router.state.location.search).toBe('?status=backlog%2Ctodo');
    expect(shownGroups()).toEqual(['Backlog', 'Todo']);

    await user.click(chip('All'));
    expect(router.state.location.search).toBe('');
    expect(pressedChips()).toEqual(['All']);
  });

  it('[web-471] two chips chosen before a render act one after the other', async () => {
    const { router } = openList('/list?status=closed');
    await chips();
    const [all, backlog, todo, closed] = ['All', 'Backlog', 'Todo', 'Closed'].map(chip);

    act(() => {
      all?.click();
      closed?.click();
    });
    await waitFor(() => expect(router.state.location.search).toBe('?status=closed'));

    act(() => {
      backlog?.click();
      todo?.click();
    });
    await waitFor(() =>
      expect(router.state.location.search).toBe('?status=backlog%2Ctodo%2Cclosed'),
    );
  });

  it('[web-471] Back from a task returns to the same filtered view', async () => {
    await world.seed({ id: 't1', title: 'Queued', status: 'todo' });
    const { user, router } = openList();
    await chips();
    await user.click(chip('Todo'));

    await user.click(await screen.findByRole('link', { name: 'Queued' }));
    expect(router.state.location.pathname).toBe('/tasks/t1');
    await act(() => router.navigate(-1));

    await chips();
    expect(router.state.location.search).toBe('?status=todo');
    expect(pressedChips()).toEqual(['Todo1']);
  });

  it('[web-471] drops an unknown status from the address and keeps another parameter on a chip', async () => {
    const { user, router } = openList('/list?status=stuck,done&x=1');
    await chips();
    expect(pressedChips()).toEqual(['Done']);

    await user.click(chip('Done'));

    expect(router.state.location.search).toBe('?x=1');
  });
});

describe('groups', () => {
  it('[web-472] shows every group but an empty Blocked in order, each empty one with its sentence or its add box', async () => {
    openList();
    await group('Closed');
    await screen.findByText('There are no closed tasks.');

    expect(shownGroups()).toEqual(GROUPS.filter((name) => name !== 'Blocked'));
    expect(screen.getByRole('button', { name: 'New task in Backlog' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'New task in Todo' })).toBeEnabled();
    for (const sentence of [
      "No proposals. An agent's follow-up tasks land here.",
      'No agent is running. A task starts here when a worker takes it.',
      'No tasks.',
      'Nothing needs you. A task lands here when its agent finishes or asks a question.',
      'Finished tasks land here.',
    ]) {
      expect(screen.getByText(sentence)).toBeVisible();
    }
  });

  it('[web-764] puts a task waiting on another in the Blocked group after Todo, with its chip, and no other', async () => {
    world.features = ['proposal-seen', 'dependencies'];
    await world.seed({ id: 'r1', title: 'The blocker', status: 'running' });
    await world.seed({ id: 't1', title: 'Waits', status: 'todo' });
    await world.seed({ id: 't2', title: 'Free', status: 'todo' });
    world.dependencies.set('t1', ['r1']);
    openList();

    const blocked = await group('Blocked');
    await rowOf('Free');

    expect(shownGroups()).toEqual(GROUPS);
    expect(within(blocked).getByRole('listitem', { name: 'Waits' })).toBeInTheDocument();
    expect(within(await group('Todo')).queryByRole('listitem', { name: 'Waits' })).toBeNull();
    const labels = within(screen.getByRole('group', { name: 'Filters' }))
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(labels.slice(0, 5)).toEqual(['All', 'Proposals', 'Backlog', 'Todo1', 'Blocked1']);
  });

  it('[web-764] hides Blocked while nothing is blocked, unless its chip is on, and then says so', async () => {
    world.features = ['proposal-seen', 'dependencies'];
    await world.seed({ id: 't2', title: 'Free', status: 'todo' });
    const { user } = openList();
    await rowOf('Free');

    expect(shownGroups()).not.toContain('Blocked');

    await user.click(chip('Blocked'));

    const blocked = await group('Blocked');
    expect(within(blocked).getByText('No task waits for another.')).toBeVisible();
    expect(within(blocked).queryByRole('button', { name: /New task/ })).toBeNull();
  });

  it('[web-473] asks for closed tasks only while the Closed group shows, over one open-task poll', async () => {
    await world.seed({ id: 't1', title: 'Queued', status: 'todo' });
    const { user } = openList('/list?status=todo');
    await rowOf('Queued');

    expect(closedRequests()).toEqual([]);
    expect(world.taskLists).toHaveLength(1);

    await user.click(chip('Closed'));
    await screen.findByText('There are no closed tasks.');
    expect(closedRequests()).toHaveLength(1);
  });

  it('[web-473] counts closed tasks on their chip once they are loaded', async () => {
    await world.seed({
      id: 'c1',
      title: 'Gone',
      status: 'done',
      overrides: { closed: true },
    });
    const { user } = openList('/list?status=todo');
    await chips();
    expect(chip('Closed').textContent).toBe('Closed');

    await user.click(chip('Closed'));

    await waitFor(() => expect(chip('Closed').textContent).toBe('Closed1'));
  });
});

describe('rows', () => {
  it('[web-474] a proposal names its parent and project; a closed row its status', async () => {
    world.features = ['proposal-seen', 'projects'];
    world.projects = [
      { id: '11111111-1111-4111-8111-111111111111', name: 'Home', icon: '🏠' },
      { id: '22222222-2222-4222-8222-222222222222', name: 'Work' },
    ];
    await world.seed({ id: 'parent', title: 'The plan', icon: '🧭', status: 'running' });
    await world.seed({
      id: 'p1',
      title: 'Follow-up',
      status: 'backlog',
      overrides: { proposed: true, createdBy: 'agent', parentId: 'parent' },
    });
    await world.seed({
      id: 'c1',
      title: 'Old',
      status: 'waiting',
      overrides: { closed: true, updatedAt: isoAt(-minutes(5)) },
    });
    openList();

    const proposalRow = await rowOf('Follow-up, not seen');
    expect(proposalRow).toHaveTextContent('Agent of');
    expect(within(proposalRow).getByRole('link', { name: 'The plan' })).toBeVisible();
    expect(proposalRow).toHaveTextContent('Agent of 🧭The plan');
    await waitFor(() => expect(proposalRow).toHaveTextContent('🏠Home'));
    expect(proposalRow).not.toHaveTextContent('Proposed');
    const closedRow = await rowOf('Old');
    expect(closedRow).toHaveTextContent('Waiting');
    expect(closedRow).toHaveTextContent('5 min ago');
  });

  it('[web-474] a needs-me row shows the last message and a click on its empty space opens the task', async () => {
    await world.seed({
      id: 'n1',
      title: 'Asked',
      status: 'needs-me',
      note: 'Which database?',
      overrides: { openQuestion: true },
    });
    const { user, router } = openList('/list?status=needs-me');

    const row = await rowOf('Asked');
    expect(within(row).getByText('Which database?')).toBeVisible();
    expect(within(row).getByText('Question')).toBeVisible();
    await user.click(within(row).getByText('Which database?'));

    expect(router.state.location.pathname).toBe('/tasks/n1');
  });

  it('[web-490] a question sent with no text has its tag and no line, locked or not', async () => {
    await world.seed({
      id: 'n1',
      title: 'Asked',
      status: 'needs-me',
      overrides: {
        openQuestion: true,
        lastNote: {
          createdAt: isoAt(-minutes(5)),
          preview: null,
          author: 'agent',
          kind: 'question',
        },
      },
    });
    openList('/list?status=needs-me');

    const row = await rowOf('Asked');
    expect(within(row).getByText('Question')).toBeVisible();
    expect(row).not.toHaveTextContent('The question cannot be read');
    expect(row).not.toHaveTextContent('Waits for your answer');
  });
});

describe('a take-back in the List', () => {
  it('[web-501] marks the sentence with the failure icon the board uses', async () => {
    const takenBack = 'Taken back from mac: no sign of life for 20 minutes.';
    world.features = ['server-note-text'];
    await world.seed({
      id: 'n1',
      title: 'Lost its worker',
      status: 'needs-me',
      overrides: {
        lastNote: {
          createdAt: isoAt(-minutes(5)),
          preview: null,
          author: 'server',
          kind: 'event',
          serverText: takenBack,
        },
      },
    });
    openList('/list?status=needs-me');

    const reason = (await screen.findByText(takenBack)).closest('[data-reason="failure"]');

    expect(reason).toHaveAttribute('data-tone', 'danger');
    expect(reason?.querySelector('svg')).not.toBeNull();
  });
});

describe('the meta line', () => {
  it('[web-485] puts what holds the task back before its other tags', async () => {
    world.features = ['dependencies'];
    await world.seed({ id: 'b0', title: 'The blocker', status: 'running' });
    await world.seed({
      id: 'b1',
      title: 'Held back',
      status: 'backlog',
      labels: ['frontend'],
      overrides: { openQuestion: true, autoDone: true },
    });
    world.dependencies.set('b1', ['b0']);
    openList('/list?status=backlog');

    await waitFor(async () =>
      expect((await rowOf('Held back')).textContent).toMatch(
        /Question.*Waits for The blocker.*Auto-done/,
      ),
    );
    expect(await rowOf('Held back')).not.toHaveTextContent('frontend');
  });
});

describe('a usage hold on a row', () => {
  it('[web-485] a Todo row held by a machine says so after what it waits for', async () => {
    world.features = ['dependencies', 'proposal-seen'];
    world.machines = [{ name: 'laptop', clientStatus: 'current' }];
    world.usageTexts.set(
      'laptop',
      readFileSync(join(process.cwd(), '../cli/test/fixtures/usage-document.json'), 'utf8'),
    );
    await world.seed({ id: 'b0', title: 'The blocker', status: 'running' });
    await world.seed({ id: 't1', title: 'Held back', status: 'todo', labels: ['frontend'] });
    world.dependencies.set('t1', ['b0']);
    openList('/list?status=blocked');

    await waitFor(async () =>
      expect((await rowOf('Held back')).textContent).toMatch(
        /Waits for The blocker.*Usage hold, ends in 6 h.*waits/,
      ),
    );
  });

  it('[web-490] a held row says nothing of the hold while an online machine can take it', async () => {
    world.features = ['machine-presence'];
    world.onlineWithinSeconds = 60;
    world.machines = [
      { name: 'laptop', clientStatus: 'current' },
      { name: 'mini', clientStatus: 'current', lastSeenAt: isoAt(0) },
      { name: 'old-box', clientStatus: 'current', lastSeenAt: isoAt(-minutes(180)) },
    ];
    world.usageTexts.set(
      'laptop',
      JSON.stringify({
        reached: ['fiveHour'],
        windows: { fiveHour: { resetsAt: isoAt(minutes(300)) } },
        heldTasks: ['t1', 't2'],
      }),
    );
    world.usageTexts.set('mini', JSON.stringify({ openTasks: ['t1'] }));
    world.usageTexts.set('old-box', JSON.stringify({ openTasks: ['t2'] }));
    await world.seed({ id: 't1', title: 'Free on mini', status: 'todo' });
    await world.seed({ id: 't2', title: 'Held back', status: 'todo' });
    openList('/list?status=todo');

    await waitFor(async () =>
      expect(await rowOf('Held back')).toHaveTextContent('Usage hold, ends in 5 h'),
    );
    expect(await rowOf('Free on mini')).not.toHaveTextContent('Usage hold');
  });
});

describe('the machine on a row', () => {
  it.each([
    { name: 'with no activity since the stop', ago: 10, halted: true },
    { name: 'active after the stop', ago: 1, halted: false },
  ])('[web-695] a running task on a stopped machine, $name', async ({ ago, halted }) => {
    world.features = ['stopped-workers'];
    world.machines = [{ name: 'mini', clientStatus: 'current', lastSeenAt: isoAt(0) }];
    world.stoppedWorkers = [{ name: 'mini', reason: 'crash', since: isoAt(-minutes(5)) }];
    await world.seed({
      id: 'r1',
      title: 'Index',
      status: 'running',
      overrides: { machine: 'mini', lastActiveAt: isoAt(-minutes(ago)) },
    });
    const rows = openList('/list?status=running');

    await screen.findByText(/Rumo Server keeps trying/);
    await waitFor(async () =>
      expect(within(await rowOf('Index')).queryByRole('img', { name: 'stopped' }) !== null).toBe(
        halted,
      ),
    );
    expect((await rowOf('Index')).textContent.includes(`active ${ago} min ago`)).toBe(!halted);
    rows.unmount();

    openList('/list?status=needs-me');
    await screen.findByText(/Rumo Server keeps trying/);
    const now = await screen.findByRole('list', { name: halted ? 'Signals' : 'Running now' });
    await waitFor(() => expect(now.textContent.includes('This task is not running.')).toBe(halted));
    expect(screen.queryByRole('list', { name: 'Running now' }) === null).toBe(halted);
  });

  it('[web-694] names the mark of a stopped machine stopped, not offline', async () => {
    world.features = ['stopped-workers'];
    world.machines = [{ name: 'mini', clientStatus: 'current', lastSeenAt: isoAt(0) }];
    world.stoppedWorkers = [{ name: 'mini', reason: 'crash', since: isoAt(0) }];
    await world.seed({
      id: 't1',
      title: 'Export',
      status: 'todo',
      overrides: { machine: 'mini', directoryId: '4f8d9a50-0000-4000-8000-000000000001' },
    });
    openList('/list?status=todo');

    await waitFor(async () =>
      expect(
        within(await rowOf('Export')).getByRole('img', { name: 'stopped' }),
      ).toBeInTheDocument(),
    );
    expect(within(await rowOf('Export')).queryByRole('img', { name: 'offline' })).toBeNull();
  });

  it('[web-474] names the machine and lane of a running task and marks a pinned machine that is offline', async () => {
    world.features = ['machine-presence'];
    world.onlineWithinSeconds = 60;
    world.machines = [{ name: 'mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(180)) }];
    await world.seed({
      id: 't1',
      title: 'Export',
      status: 'todo',
      overrides: { machine: 'mini', directoryId: '4f8d9a50-0000-4000-8000-000000000001' },
    });
    await world.seed({
      id: 'r1',
      title: 'Index',
      status: 'running',
      overrides: { machine: 'laptop', lane: 'main', lastActiveAt: isoAt(-minutes(3)) },
    });
    openList('/list?status=todo,running');

    const running = await rowOf('Index');
    expect(running).toHaveTextContent('laptop · main');
    expect(running).toHaveTextContent('active 3 min ago');
    await waitFor(async () =>
      expect(
        within(await rowOf('Export')).getByRole('img', { name: 'offline' }),
      ).toBeInTheDocument(),
    );
    expect(await rowOf('Export')).toHaveTextContent(
      'mini is offline, last seen 3 h ago. This task waits for it.',
    );
  });
});

describe('row actions', () => {
  it('[web-475] Move to Todo is disabled, saying why, when the task cannot be read here', async () => {
    const task = await world.seed({ id: 'b1', title: 'x', status: 'backlog' });
    task.title = await seal(await OWNER_KEYS, bindings.title({ task: 'other' }), 'x');
    openList('/list?status=backlog');

    const row = await rowOf('Unreadable task');
    expect(within(row).getByRole('button', { name: 'Move to Todo' })).toBeDisabled();
    expect(within(row).getByText('The prompt cannot be read here.')).toBeVisible();
  });

  it('[web-475] only a quiet running task offers Take back, which asks first', async () => {
    await world.seed({
      id: 'r1',
      title: 'Quiet one',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(30)) },
    });
    await world.seed({
      id: 'r2',
      title: 'Busy one',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(1)) },
    });
    const { user } = openList('/list?status=running');

    expect(
      within(await rowOf('Busy one')).queryByRole('button', { name: 'Take back' }),
    ).not.toBeInTheDocument();
    await user.click(within(await rowOf('Quiet one')).getByRole('button', { name: 'Take back' }));
    const dialog = await screen.findByRole('dialog');
    expect(world.commandsTo(takeBackClientTaskRoute)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Take back' }));

    await waitFor(() => expect(world.commandsTo(takeBackClientTaskRoute)).toEqual([{ id: 'r1' }]));
  });

  it('[web-475] [web-476] Reopen returns a closed task to its status and says where it is', async () => {
    await world.seed({
      id: 'c1',
      title: 'Bring me back',
      status: 'done',
      overrides: { closed: true },
    });
    const { user } = openList('/list?status=done,closed');

    await user.click(within(await rowOf('Bring me back')).getByRole('button', { name: 'Reopen' }));

    expect(world.commandsTo(setClosedClientTaskRoute)).toEqual([{ id: 'c1', closed: false }]);
    const closed = await group('Closed');
    expect(await within(closed).findByRole('status')).toHaveTextContent(
      'Bring me back reopened. It is in Done.',
    );
    expect(within(closed).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(
      await within(await group('Done')).findByRole('link', { name: 'Bring me back' }),
    ).toBeVisible();
  });

  it('[web-476] a reopened proposal says it is in Proposed by agents, where its row goes', async () => {
    await world.seed({
      id: 'p1',
      title: 'Old idea',
      status: 'backlog',
      overrides: { closed: true, proposed: true, createdBy: 'agent' },
    });
    const { user } = openList('/list?status=proposals,closed');

    await user.click(within(await rowOf('Old idea')).getByRole('button', { name: 'Reopen' }));

    const closed = await group('Closed');
    expect(await within(closed).findByRole('status')).toHaveTextContent(
      'Old idea reopened. It is in Proposed by agents.',
    );
    expect(
      await within(await group('Proposed by agents')).findByRole('link', { name: 'Old idea' }),
    ).toBeVisible();
  });

  it('[web-476] Move to Todo of a task that resumes says it went to the top', async () => {
    await world.seed({
      id: 'b1',
      title: 'Half done',
      status: 'backlog',
      overrides: { next: 'resume' },
    });
    const { user } = openList('/list?status=backlog');

    await user.click(
      within(await rowOf('Half done')).getByRole('button', { name: 'Move to Todo' }),
    );

    expect(
      await screen.findByText('moved to Todo. It is at the top of Todo, resuming.'),
    ).toBeVisible();
  });

  it('[web-478] a refused Reopen shows its sentence on the row and in a toast, and the row stays', async () => {
    await world.seed({
      id: 'c1',
      title: 'Stuck',
      status: 'done',
      overrides: { closed: true },
    });
    world.failCommand = setClosedClientTaskRoute.path;
    const { user } = openList('/list?status=closed');

    await user.click(within(await rowOf('Stuck')).getByRole('button', { name: 'Reopen' }));

    const sentence = 'The task could not be reopened. It is running: wait until it reports back.';
    expect(await within(await rowOf('Stuck')).findByText(sentence)).toBeVisible();
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-478] a refused Take back shows its sentence on the row and in a toast', async () => {
    await world.seed({
      id: 'r1',
      title: 'Quiet one',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(30)) },
    });
    world.failCommand = takeBackClientTaskRoute.path;
    const { user } = openList('/list?status=running');
    await user.click(within(await rowOf('Quiet one')).getByRole('button', { name: 'Take back' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Take back' }),
    );

    const sentence =
      'The task could not be taken back. The server refused it in its current state.';
    expect(await within(await rowOf('Quiet one')).findByText(sentence)).toBeVisible();
    expect(toastOf()).toHaveTextContent(sentence);
  });
});

describe('focus after a refused Take back from a signal', () => {
  it('[web-477] stays on the signal button', async () => {
    await world.seed({
      id: 'r1',
      title: 'Quiet one',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(30)) },
    });
    world.failCommand = takeBackClientTaskRoute.path;
    let answer = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input).includes(takeBackClientTaskRoute.path)) await held;
      return world.fetch(input as string, init);
    });
    const { user } = renderApp({
      path: '/list?status=needs-me',
      check: world.check,
      clock: frozenClock,
    });
    const takeBack = async (): Promise<HTMLElement> =>
      within(await screen.findByRole('list', { name: 'Signals' })).getByRole('button', {
        name: 'Take back',
      });

    await user.click(await takeBack());
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Take back' }),
    );

    await act(async () => answer());
    await screen.findAllByText(/could not be taken back/);
    await waitFor(async () => expect(await takeBack()).toHaveFocus());
  });
});

describe('focus after a row without a confirmation leaves', () => {
  it('[web-477] goes to the next row title, and to the group head after the last', async () => {
    for (const [id, title, at] of [
      ['c1', 'Newer', 1],
      ['c2', 'Older', 2],
    ] as const) {
      await world.seed({
        id,
        title,
        status: 'done',
        overrides: { closed: true, updatedAt: isoAt(-minutes(at)) },
      });
    }
    const { user } = openList('/list?status=closed');

    await user.click(within(await rowOf('Newer')).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Older' })).toHaveFocus());

    await user.click(within(await rowOf('Older')).getByRole('button', { name: 'Reopen' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'Closed' })).toHaveFocus(),
    );
  });
});

describe('reorder outside Backlog', () => {
  const todo = (id: string, title: string, overrides: Record<string, unknown> = {}) =>
    world.seed({ id, title, status: 'todo', overrides });

  it('[web-479] Space, arrow down, Space moves a Todo row among its peers', async () => {
    await todo('a', 'Alpha');
    await todo('b', 'Bravo');
    const { user } = openList('/list?status=todo');
    (await screen.findByRole('button', { name: 'Move Alpha' })).focus();

    await user.keyboard(' {ArrowDown} ');

    await waitFor(() => expect(world.moves).toEqual([{ id: 'a', status: 'todo', afterId: 'b' }]));
  });

  it('[web-479] a Todo row that resumes is not moved past one that starts afresh', async () => {
    await todo('a', 'Resumes', { next: 'resume' });
    await todo('b', 'Fresh');
    const { user } = openList('/list?status=todo');
    (await screen.findByRole('button', { name: 'Move Resumes' })).focus();

    await user.keyboard(' {ArrowDown}');
    expect(screen.getByText('Resumes stay first.')).toBeInTheDocument();
    await user.keyboard(' ');

    expect(screen.getByText('Resumes dropped where it was.')).toBeInTheDocument();
    expect(world.moves).toEqual([]);
  });

  it('[web-479] the other groups have no handle', async () => {
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    openList('/list?status=done');
    await rowOf('Finished');

    expect(screen.queryByRole('button', { name: 'Move Finished' })).not.toBeInTheDocument();
  });

  it('[web-479] dragging a proposal onto another sends its anchors and keeps it proposed', async () => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function layout(this: HTMLElement): DOMRect {
      const row = this.closest<HTMLElement>("li[data-kind='proposals']");
      if (row === null && this.dataset.drop === 'proposals') return new DOMRect(0, 0, 600, 600);
      if (row === null) return original.call(this);
      const top =
        100 + [...document.querySelectorAll("li[data-kind='proposals']")].indexOf(row) * 56;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        width: 600,
        height: 56,
        right: 600,
        bottom: top + 56,
        toJSON: () => ({}),
      };
    };
    for (const [id, title] of [
      ['p1', 'One'],
      ['p2', 'Two'],
    ] as const) {
      await world.seed({ id, title, status: 'backlog', overrides: { proposed: true } });
    }
    openList('/list?status=proposals');

    await dragCard(
      await screen.findByRole('button', { name: 'Move One' }),
      await rowOf('Two, not seen'),
    );

    await waitFor(() =>
      expect(world.moves).toEqual([{ id: 'p1', status: 'backlog', afterId: 'p2' }]),
    );
    await settleAfterDrag();
    HTMLElement.prototype.getBoundingClientRect = original;
  });
});

describe('Needs me', () => {
  it('[web-480] shows the signals above the group only when Needs me is the filter', async () => {
    world.features = ['proposal-seen', 'machine-presence'];
    world.onlineWithinSeconds = 60;
    world.machines = [{ name: 'mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(180)) }];
    await world.seed({
      id: 'p1',
      title: 'An idea',
      status: 'backlog',
      overrides: { proposed: true },
    });
    await world.seed({
      id: 't1',
      title: 'Export',
      status: 'todo',
      overrides: {
        machine: 'mini',
        directoryId: '4f8d9a50-0000-4000-8000-000000000001',
      },
    });
    await world.seed({
      id: 'r1',
      title: 'Index',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(32)) },
    });
    await world.seed({ id: 'n1', title: 'Answer me', status: 'needs-me' });
    const { user } = openList('/list?status=needs-me');

    const signals = await screen.findByRole('list', { name: 'Signals' });
    expect(within(signals).getByRole('link', { name: '1 proposal not seen' })).toHaveAttribute(
      'href',
      '/list?status=proposals',
    );
    await waitFor(() =>
      expect(signals).toHaveTextContent(
        'Export mini is offline, last seen 3 h ago. This task waits for it.',
      ),
    );
    expect(signals).toHaveTextContent('Index active 32 min ago');
    expect(within(signals).getByRole('button', { name: 'Take back' })).toBeEnabled();

    await user.click(chip('All'));
    expect(screen.queryByRole('list', { name: 'Signals' })).not.toBeInTheDocument();
  });

  it('[web-481] with nothing needing you, says so, what runs now and the next wake-up', async () => {
    world.features = ['schedules'];
    await world.seed({
      id: 'r1',
      title: 'Index',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(1)) },
    });
    await world.seedSchedule({ id: '66666666-6666-4666-8666-666666666661', title: 'Triage' });
    openList('/list?status=needs-me');

    expect(await screen.findByRole('heading', { name: 'Nothing needs you.' })).toBeVisible();
    expect(
      within(screen.getByRole('list', { name: 'Running now' })).getByRole('link', {
        name: 'Index',
      }),
    ).toBeVisible();
    const wake = await screen.findByRole('list', { name: 'Next wake-up' });
    expect(wake).toHaveTextContent('Next wake-up:Triagein 1 h');
    expect(screen.queryByRole('heading', { name: 'Needs me' })).not.toBeInTheDocument();
  });

  it('[web-481] moving the last merged task leaves focus on Nothing needs you.', async () => {
    const pr = await seal(await OWNER_KEYS, bindings.pr('any'), 'https://x.example/pull/1');
    await world.seed({
      id: 'n1',
      title: 'Merged one',
      status: 'needs-me',
      overrides: { prs: [{ id: 'pr', pr, state: 'merged' }] },
    });
    const { user } = openList('/list?status=needs-me');

    await user.click(await screen.findByRole('button', { name: 'Move merged to Done (1)' }));

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Nothing needs you.' })).toHaveFocus(),
    );
  });

  it('[web-482] Move merged to Done sits in the Needs me head and moves only merged tasks', async () => {
    const pr = await seal(await OWNER_KEYS, bindings.pr('any'), 'https://x.example/pull/1');
    await world.seed({
      id: 'n1',
      title: 'Merged one',
      status: 'needs-me',
      overrides: { prs: [{ id: 'pr', pr, state: 'merged' }] },
    });
    await world.seed({ id: 'n2', title: 'Still open', status: 'needs-me' });
    const { user } = openList('/list?status=needs-me');

    await user.click(await screen.findByRole('button', { name: 'Move merged to Done (1)' }));

    await waitFor(() => expect(world.doneIds).toEqual(['n1']));
    expect(world.commandsTo(doneClientTaskRoute).length).toBeLessThanOrEqual(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Needs me' })).toHaveFocus();
  });
});

describe('loading and several servers', () => {
  it('[web-481] shows three placeholder lines in each shown group while loading', async () => {
    vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      String(input).includes(listClientTasksRoute.path)
        ? new Promise<Response>(() => undefined)
        : world.fetch(input as string, init),
    );
    renderApp({ path: '/list?status=todo,done', check: world.check, clock: frozenClock });

    const todo = await screen.findByRole('region', { name: 'Todo' });
    expect(todo).toHaveAttribute('aria-busy', 'true');
    expect(todo.querySelectorAll('.rumo-loading-block')).toHaveLength(3);
    expect(screen.getAllByText('Loading…')).toHaveLength(1);
  });

  it('[web-483] rows of two servers show together, each naming its server', async () => {
    await openTwoServers('/list?status=todo', { id: 'b1', title: 'On B', status: 'todo' });

    expect(await rowOf('On B')).toHaveTextContent('Server B');
    expect(await rowOf('On A')).toBeVisible();
    expect(screen.getAllByRole('group', { name: 'Filters' })).toHaveLength(1);
  });

  it('[web-488] names the server whose closed tasks could not be loaded and keeps the rows of the other', async () => {
    const { user, b } = await openTwoServers(
      '/list?status=closed',
      { id: 'b1', title: 'Shut on B', status: 'done', overrides: { closed: true } },
      async (a, other) => {
        await a.seed({
          id: 'a2',
          title: 'Shut on A',
          status: 'done',
          overrides: { closed: true },
        });
        other.failing.add('closed-list');
      },
    );

    const sentence = await screen.findByText('The closed tasks of Server B could not be loaded.');
    const closed = await group('Closed');
    expect(closed).toContainElement(sentence);
    expect(await within(closed).findByRole('link', { name: 'Shut on A' })).toBeVisible();
    expect(within(closed).getAllByRole('alert')).toHaveLength(1);

    b.failing.delete('closed-list');
    await user.click(within(closed).getByRole('button', { name: 'Try again' }));

    expect(await within(closed).findByRole('link', { name: 'Shut on B' })).toBeVisible();
    expect(sentence).not.toBeInTheDocument();
  });

  it("[web-484] the link to a reopened task opens it on the task's own server", async () => {
    const { user, router } = await openTwoServers('/list?status=closed', {
      id: 'b1',
      title: 'Shut on B',
      status: 'done',
      overrides: { closed: true },
    });
    await user.click(within(await rowOf('Shut on B')).getByRole('button', { name: 'Reopen' }));

    await user.click(await screen.findByRole('link', { name: 'Shut on B' }));

    expect(router.state.location.pathname).toBe('/tasks/b1');
    expect(await screen.findByRole('heading', { name: 'Shut on B' })).toBeVisible();
  });
});

it('[web-478] a refused Move to Todo keeps the row with its sentence and a toast', async () => {
  await world.seed({ id: 'b1', title: 'Parked', status: 'backlog' });
  world.failCommand = moveClientTaskRoute.path;
  const { user } = openList('/list?status=backlog');

  await user.click(within(await rowOf('Parked')).getByRole('button', { name: 'Move to Todo' }));

  const sentence = 'The task could not be moved. It is running: wait until it reports back.';
  expect(await within(await rowOf('Parked')).findByText(sentence)).toBeVisible();
  expect(toastOf()).toHaveTextContent(sentence);
});

describe('going back from a task', () => {
  it.each([
    ['its title', (row: HTMLElement) => within(row).getByRole('link', { name: 'Ship the badge' })],
    ['the rest of its row', (row: HTMLElement) => row],
  ])('[web-037] a task opened from List by %s leads back to it as filtered', async (_name, at) => {
    await world.seed({ id: 't1', title: 'Ship the badge', status: 'needs-me' });
    media.width = 900;
    const { user, router } = openList('/list?status=needs-me');

    await user.click(at(await rowOf('Ship the badge')));
    await user.click(await screen.findByRole('link', { name: /^Conversation/ }));
    const back = await screen.findByRole('link', { name: 'Back to List' });
    await user.click(back);

    expect(router.state.location).toMatchObject({ pathname: '/list', search: '?status=needs-me' });
  });
});
