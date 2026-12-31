import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { seal } from '@rumo/sealing';
import { bindings } from '@rumo/sealing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useColumnStates } from '../src/routes/board/column-state.js';
import { POLL_MS } from '../src/tasks/task-list.js';
import { media } from './setup.js';
import {
  BoardWorld,
  FROZEN_NOW,
  OWNER_KEYS,
  frozenClock,
  hours,
  isoAt,
  minutes,
} from './board-world.js';
import {
  cardNamed,
  cardsIn,
  columnNamed,
  dragCard,
  installBoardLayout,
  settleAfterDrag,
} from './board-drag.js';
import { inPlace, toastOf } from './page-helpers.js';
import { renderApp } from './render.js';
import { TaskWorld } from './task-world.js';
import { openTwoServers } from './two-servers.js';

const COLUMN = {
  backlog: /^backlog/i,
  proposals: /^proposals/i,
  closed: /^closed/i,
  waiting: /^waiting/i,
  todo: /^todo/i,
  blocked: /^blocked/i,
  running: /^running/i,
  needsMe: /^needs me/i,
  done: /^done/i,
};

let world: BoardWorld;
let restoreLayout: () => void;

const openBoard = (check = world.check) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ check, clock: frozenClock });
};

beforeEach(() => {
  world = new BoardWorld({ session: 'not-required' });
  restoreLayout = installBoardLayout();
});

afterEach(async () => {
  restoreLayout();
  cleanup();
  if (vi.isFakeTimers()) await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const usageDocumentOfCli = (): string =>
  readFileSync(join(process.cwd(), '../cli/test/fixtures/usage-document.json'), 'utf8');

describe('a usage hold', () => {
  it('[web-490] a Todo card held by the usage document of a machine says when the hold ends', async () => {
    const sealed = await seal(
      await OWNER_KEYS,
      bindings.machineDocument('machine.usage', 'laptop'),
      usageDocumentOfCli(),
    );
    world.machines = [{ name: 'laptop', clientStatus: 'current', usage: sealed }];
    await world.seed({ id: 't1', title: 'Held', status: 'todo' });
    await world.seed({ id: 't2', title: 'Free', status: 'todo' });
    openBoard();

    await waitFor(() => expect(cardNamed('Held')).toHaveTextContent('Usage hold, ends in 6 h'));
    expect(cardNamed('Free')).not.toHaveTextContent('Usage hold');
  });

  it('[web-490] a held card says nothing of the hold while an online machine can take it', async () => {
    const usageOf = async (name: string, document: object) =>
      seal(
        await OWNER_KEYS,
        bindings.machineDocument('machine.usage', name),
        JSON.stringify(document),
      );
    const holding = {
      reached: ['fiveHour'],
      windows: { fiveHour: { resetsAt: isoAt(hours(5)) } },
      heldTasks: ['t1', 't2'],
    };
    world.features = ['machine-presence'];
    world.onlineWithinSeconds = 60;
    world.machines = [
      { name: 'laptop', clientStatus: 'current', usage: await usageOf('laptop', holding) },
      {
        name: 'mini',
        clientStatus: 'current',
        lastSeenAt: isoAt(0),
        usage: await usageOf('mini', { openTasks: ['t1'] }),
      },
      {
        name: 'old-box',
        clientStatus: 'current',
        lastSeenAt: isoAt(-hours(3)),
        usage: await usageOf('old-box', { openTasks: ['t2'] }),
      },
    ];
    await world.seed({ id: 't1', title: 'Free on mini', status: 'todo' });
    await world.seed({ id: 't2', title: 'Held', status: 'todo' });
    openBoard();

    await waitFor(() => expect(cardNamed('Held')).toHaveTextContent('Usage hold, ends in 5 h'));
    expect(cardNamed('Free on mini')).not.toHaveTextContent('Usage hold');
  });
});

describe('the proposals of a card', () => {
  it('[web-459] [web-460] the card links to the proposals in List with its count, and following the mark does not open the card', async () => {
    await world.seed({ id: 'p1', title: 'Parent', status: 'todo' });
    for (const id of ['c1', 'c2']) {
      await world.seed({
        id,
        title: id,
        status: 'backlog',
        overrides: { createdBy: 'agent', proposed: true, parentId: 'p1' },
      });
    }
    const { user, router } = openBoard();

    await user.click(await screen.findByRole('link', { name: '2 proposed, open them in List' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/list'));
    expect(router.state.location.search).toBe('?status=proposals');
  });
});

describe('columns and counts', () => {
  it('[web-027] the board shows six tracks, Proposals over Backlog and Running over Waiting, with counts and Closed as a bar', async () => {
    await world.seed({ id: 'b1', title: 'In backlog', status: 'backlog' });
    await world.seed({
      id: 'p1',
      title: 'Proposed one',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await world.seed({
      id: 'p2',
      title: 'Started one',
      status: 'todo',
      overrides: { createdBy: 'agent', proposed: false },
    });
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    await world.seed({ id: 'r1', title: 'Running now', status: 'running' });
    await world.seed({ id: 'n1', title: 'Needs a look', status: 'needs-me' });
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    openBoard();

    expect(await screen.findByRole('link', { name: 'Finished' })).toBeInTheDocument();
    const regions = screen
      .getAllByRole('region')
      .map((region) => region.getAttribute('aria-label'));
    expect(regions).toEqual([
      'Proposals 1',
      'Backlog 1',
      'Todo 2',
      'Running 1',
      'Waiting 1',
      'Needs me 1',
      'Done 1',
    ]);
    expect(screen.getByRole('button', { name: 'Open Closed' })).toBeInTheDocument();
    expect(cardsIn(columnNamed(COLUMN.proposals))).toEqual(['Proposed one']);
    expect(cardsIn(columnNamed(COLUMN.backlog))).toEqual(['In backlog']);
    expect(columnNamed(COLUMN.waiting).parentElement).toBe(
      columnNamed(COLUMN.running).parentElement,
    );
    expect(columnNamed(COLUMN.proposals).parentElement).toBe(
      columnNamed(COLUMN.backlog).parentElement,
    );
    expect(columnNamed(COLUMN.todo).parentElement).not.toBe(
      columnNamed(COLUMN.running).parentElement,
    );
  });

  it('[web-027] a schedule occurrence shows the title, icon and labels sealed for its schedule', async () => {
    const keys = await OWNER_KEYS;
    const schedule = 'sched-1';
    const seeded = await world.seed({ id: 'occurrence-1', title: 'placeholder', status: 'todo' });
    Object.assign(seeded, {
      scheduleId: schedule,
      title: await seal(keys, bindings.title({ schedule }), 'Hourly sync check'),
      icon: await seal(keys, bindings.icon({ schedule }), '🚀'),
      labels: await seal(keys, bindings.labels({ schedule }), JSON.stringify(['ops'])),
    });
    openBoard();

    await screen.findByRole('link', { name: 'Hourly sync check' });
    const card = cardNamed('Hourly sync check');
    expect(within(card).getByText('ops')).toBeInTheDocument();
    expect(within(card).getByRole('img', { name: /🚀/ })).toBeInTheDocument();
  });

  it('[web-109] Waiting is not rendered while nothing waits', async () => {
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    openBoard();

    await screen.findByRole('link', { name: 'To do' });
    expect(screen.queryByRole('region', { name: COLUMN.waiting })).not.toBeInTheDocument();
  });

  it('[web-109] with nothing running and something waiting, Running keeps its box and Waiting sits under it', async () => {
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    openBoard();

    await screen.findByRole('link', { name: 'Waiting on CI' });
    const running = columnNamed(COLUMN.running);
    expect(running).toHaveAttribute('aria-label', 'Running 0');
    expect(within(running).getByText(/No agent is running/)).toBeInTheDocument();
    expect(columnNamed(COLUMN.waiting).parentElement).toBe(running.parentElement);
    expect(running.nextElementSibling).toBe(columnNamed(COLUMN.waiting));
  });

  it('[web-769] a task waiting on another sits in Blocked under Todo, which keeps only what can start', async () => {
    world.features = ['dependencies'];
    await world.seed({ id: 'r1', title: 'The blocker', status: 'running' });
    await world.seed({ id: 't1', title: 'Can start', status: 'todo' });
    await world.seed({ id: 't2', title: 'Has to wait', status: 'todo' });
    world.dependencies.set('t2', ['r1']);
    openBoard();

    await screen.findByRole('link', { name: 'Has to wait' });
    const todo = columnNamed(COLUMN.todo);
    const blocked = columnNamed(COLUMN.blocked);
    expect(todo).toHaveAttribute('aria-label', 'Todo 1');
    expect(blocked).toHaveAttribute('aria-label', 'Blocked 1');
    expect(cardsIn(todo)).toEqual(['Can start']);
    expect(cardsIn(blocked)).toEqual(['Has to wait']);
    expect(todo.nextElementSibling).toBe(blocked);
    expect(document.querySelector('[data-rest="todo"]')).toBeNull();
  });

  it('[web-769] Blocked is not rendered while nothing waits on another, and Todo keeps the rest under it', async () => {
    world.features = ['dependencies'];
    await world.seed({ id: 't1', title: 'Can start', status: 'todo' });
    openBoard();

    await screen.findByRole('link', { name: 'Can start' });
    expect(screen.queryByRole('region', { name: COLUMN.blocked })).not.toBeInTheDocument();
    expect(document.querySelector('[data-rest="todo"]')).not.toBeNull();
  });

  it('[web-769] a blocked task whose only blocker is done is in Todo, with no Blocked box', async () => {
    world.features = ['dependencies'];
    await world.seed({ id: 'd1', title: 'The blocker', status: 'done' });
    await world.seed({ id: 't2', title: 'Free now', status: 'todo' });
    world.dependencies.set('t2', ['d1']);
    openBoard();

    await screen.findByRole('link', { name: 'Free now' });
    expect(cardsIn(columnNamed(COLUMN.todo))).toEqual(['Free now']);
    expect(screen.queryByRole('region', { name: COLUMN.blocked })).not.toBeInTheDocument();
  });

  it('[web-769] on a phone the Blocked section and its jump come right after Todo, and only while a task is blocked', async () => {
    media.phone = true;
    world.features = ['dependencies'];
    await world.seed({ id: 'r1', title: 'The blocker', status: 'running' });
    await world.seed({ id: 't1', title: 'Can start', status: 'todo' });
    await world.seed({ id: 't2', title: 'Has to wait', status: 'todo' });
    world.dependencies.set('t2', ['r1']);
    openBoard();

    await screen.findByRole('link', { name: 'Has to wait' });
    expect(
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-label')),
    ).toEqual([
      'Needs me 0',
      'Running 1',
      'Todo 1',
      'Blocked 1',
      'Proposals 0',
      'Backlog 0',
      'Done 0',
      'Closed 0',
    ]);
    const jumps = screen.getByRole('navigation', { name: 'Sections' });
    expect(
      within(jumps)
        .getAllByRole('button')
        .map((jump) => jump.textContent),
    ).toEqual(['Needs me', 'Running1', 'Todo1', 'Blocked1', 'Proposals', 'Backlog', 'Done']);
  });

  it('[web-027] on a phone the sections run Needs me to Closed, and Done and Closed are collapsed on every visit', async () => {
    media.phone = true;
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    await world.seed({ id: 'r1', title: 'Running now', status: 'running' });
    await world.seed({ id: 'n1', title: 'Needs a look', status: 'needs-me' });
    const first = openBoard();

    await screen.findByRole('link', { name: 'Needs a look' });
    const names = () =>
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'));
    expect(names()).toEqual([
      'Needs me 1',
      'Running 1',
      'Waiting 1',
      'Todo 1',
      'Proposals 0',
      'Backlog 0',
      'Done 1',
      'Closed 0',
    ]);
    const done = screen.getByRole('button', { name: /^Done/, expanded: false });
    expect(screen.queryByRole('link', { name: 'Finished' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-width]')).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Narrow|Collapse) / })).not.toBeInTheDocument();

    await first.user.click(done);
    expect(done).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Finished' })).toBeInTheDocument();
    first.unmount();

    openBoard();
    await screen.findByRole('link', { name: 'Needs a look' });
    expect(screen.queryByRole('link', { name: 'Finished' })).not.toBeInTheDocument();
  });

  it('[web-496] the jumps above the phone sections count each one, and a jump to Done opens it', async () => {
    media.phone = true;
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    const { user } = openBoard();
    await findTitle('To do');

    const jumps = screen.getByRole('navigation', { name: 'Sections' });
    expect(
      within(jumps)
        .getAllByRole('button')
        .map((jump) => jump.textContent),
    ).toEqual(['Needs me', 'Running', 'Todo1', 'Proposals', 'Backlog', 'Done1']);
    await user.click(within(jumps).getByRole('button', { name: /^Done/ }));

    expect(screen.getByRole('link', { name: 'Finished' })).toBeInTheDocument();
  });

  it('[web-109] on a phone Waiting is left out while nothing waits', async () => {
    media.phone = true;
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    openBoard();

    await screen.findByRole('link', { name: 'To do' });
    expect(screen.queryByRole('region', { name: COLUMN.waiting })).not.toBeInTheDocument();
  });

  it('[web-027] a tablet has the same columns and widths in a region that takes the keyboard', async () => {
    media.width = 800;
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    openBoard();

    await screen.findByRole('link', { name: 'To do' });
    const board = screen.getByRole('region', { name: 'Board' });
    expect(board).toHaveAttribute('tabindex', '0');
    expect(trackOf(columnNamed(COLUMN.done))).toHaveAttribute('data-width', 'slice');
    expect(within(board).getByRole('button', { name: 'Open Closed' })).toBeInTheDocument();
  });

  it('[web-027] each empty column holds one box naming what lands there and Needs me is tinted only with cards', async () => {
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    openBoard();

    await screen.findByRole('link', { name: 'Finished' });
    expect(
      within(columnNamed(COLUMN.running)).getByText(
        'No agent is running. A task starts here when a worker takes it.',
      ),
    ).toBeInTheDocument();
    const needsMe = columnNamed(COLUMN.needsMe);
    expect(
      within(needsMe).getByText(
        'Nothing needs you. A task lands here when its agent finishes or asks a question.',
      ),
    ).toBeInTheDocument();
    expect(needsMe).not.toHaveAttribute('data-tinted');
    expect(
      within(columnNamed(COLUMN.todo)).getByRole('button', { name: 'New task in Todo' }),
    ).toBeInTheDocument();
  });

  it('[web-027] an empty Done says finished tasks land there and a Needs me with cards is tinted', async () => {
    await world.seed({ id: 'n1', title: 'Needs a look', status: 'needs-me' });
    openBoard();

    await screen.findByRole('link', { name: 'Needs a look' });
    expect(
      within(columnNamed(COLUMN.done)).getByText('Finished tasks land here.'),
    ).toBeInTheDocument();
    expect(columnNamed(COLUMN.needsMe)).toHaveAttribute('data-tinted', 'true');
  });

  it('[web-027] the Todo box opens New task with When set to Now even when a draft holds another When', async () => {
    world = new TaskWorld({ session: 'not-required' });
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Finished' });

    await user.click(screen.getByRole('button', { name: 'New task' }));
    let dialog = await screen.findByRole('dialog', { name: 'New task' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Prompt' }), 'keep me');
    await user.click(within(dialog).getByRole('radio', { name: 'Backlog' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'New task in Todo' }));
    dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByRole('radio', { name: 'Now' })).toBeChecked();
    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue('keep me');
    await user.click(within(dialog).getByRole('radio', { name: 'Backlog' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'New task in Todo' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'New task' }));
    dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByRole('radio', { name: 'Backlog' })).toBeChecked();
  });

  it('[web-027] never writes decrypted task content to web storage', async () => {
    await world.seed({ id: 't1', title: 'Secret title', status: 'todo', icon: '🚀' });
    openBoard();

    await screen.findByRole('link', { name: 'Secret title' });
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
    expect(stored).not.toContain('Secret title');
  });
});

describe('empty board', () => {
  it('[web-027] with no tasks the board says so and offers New task without a worker notice of its own', async () => {
    const { user } = openBoard();

    expect(await screen.findByRole('heading', { name: 'No tasks yet' })).toBeInTheDocument();
    expect(screen.queryAllByRole('region')).toEqual([]);
    expect(screen.queryByText(/No worker is connected/)).not.toBeInTheDocument();
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'New task' }));
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it('[web-027] the empty board is shown on a phone without the keyboard hint or the flow row', async () => {
    media.phone = true;
    openBoard();

    await screen.findByRole('heading', { name: 'No tasks yet' });
    expect(screen.queryByText('C')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'How a task moves' })).not.toBeInTheDocument();
  });
});

describe('card', () => {
  it('[web-268] a card draws a Phosphor task icon as a glyph named in words', async () => {
    await world.seed({ id: 'p1', title: 'Glyph task', status: 'todo', icon: 'ph:rocket-launch' });
    await world.seed({
      id: 'p2',
      title: 'Unknown glyph',
      status: 'todo',
      icon: 'ph:no-such-glyph',
    });
    openBoard();

    const known = within(cardNamed(await findTitle('Glyph task'))).getByRole('img', {
      name: 'Rocket launch',
    });
    expect(known.querySelector('svg')).not.toBeNull();
    const unknown = within(cardNamed(await findTitle('Unknown glyph'))).getByRole('img', {
      name: 'No such glyph',
    });
    expect(unknown.querySelector('svg')).not.toBeNull();
    expect(known.innerHTML).not.toBe(unknown.innerHTML);
  });

  it('[web-033] a running card shows icon, title, PR icons, its activity with the machine, and the project', async () => {
    world.projects = [
      { id: '11111111-1111-4111-8111-111111111111', name: 'Home' },
      { id: '22222222-2222-4222-8222-222222222222', name: 'Work' },
    ];
    world.features = [...world.features, 'projects'];
    await world.seed({
      id: 'r1',
      title: 'Ship the thing',
      status: 'running',
      icon: '🚀',
      labels: ['infra'],
      note: 'Waiting for the build',
      overrides: {
        lastActiveAt: isoAt(-minutes(3)),
        machine: 'laptop',
        lane: 'deep',
        prs: [
          { id: 'pr1', pr: await sealPr(), state: 'open' },
          { id: 'pr2', pr: await sealPr(), state: 'merged' },
          { id: 'pr3', pr: await sealPr(), state: 'closed' },
          { id: 'pr4', pr: await sealPr(), state: 'open' },
        ],
      },
    });
    openBoard();

    const card = cardNamed(await findTitle('Ship the thing'));
    expect(within(card).getByRole('img', { name: /🚀/ })).toBeInTheDocument();
    expect(
      within(card)
        .getAllByRole('img', { name: /^PR / })
        .map((icon) => icon.getAttribute('aria-label')),
    ).toEqual(['PR open', 'PR merged', 'PR closed']);
    expect(within(card).getByText('+1')).toBeInTheDocument();
    expect(within(card).getByText('Active 3 min ago · laptop')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Ship the thing' })).toHaveAccessibleDescription(
      'Active 3 min ago · laptop. Labels: infra.',
    );
    expect(await within(card).findByText('Home')).toBeInTheDocument();
    expect(within(card).queryByText('deep')).not.toBeInTheDocument();
    expect(within(card).queryByText('infra')).not.toBeInTheDocument();
    expect(within(card).queryByText('Waiting for the build')).not.toBeInTheDocument();
  });

  it('[web-120] only a live running card marks its reason to pulse, with the text in its own element', async () => {
    await world.seed({
      id: 'r1',
      title: 'Alive',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(3)) },
    });
    await world.seed({
      id: 'r2',
      title: 'Winding down',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(3)), stopRequested: true },
    });
    await world.seed({ id: 't1', title: 'Queued', status: 'todo' });
    openBoard();

    const slotOf = async (title: string): Promise<Element | null> =>
      cardNamed(await findTitle(title)).querySelector('.rumo-card-why');
    const alive = await slotOf('Alive');
    expect(alive).toHaveAttribute('data-pulse', 'true');
    expect(alive?.querySelector('.rumo-card-why-text')).toHaveTextContent('Active 3 min ago');
    expect(await slotOf('Winding down')).not.toHaveAttribute('data-pulse');
    expect(await slotOf('Queued')).toBeNull();
  });

  it('[web-033] a Needs me card shows its last message and a question edge, and urgent and high badges show', async () => {
    await world.seed({
      id: 'n1',
      title: 'Pick a colour',
      status: 'needs-me',
      note: 'Which colour should the `badge` use?',
      overrides: { openQuestion: true, priority: 'urgent' },
    });
    await world.seed({
      id: 'n2',
      title: 'Quiet one',
      status: 'needs-me',
      overrides: { priority: 'low' },
    });
    openBoard();

    const card = cardNamed(await findTitle('Pick a colour'));
    expect(card.querySelector('.rumo-card-why-text')).toHaveTextContent(
      'Which colour should the badge use?',
    );
    expect(card.querySelector('[data-reason="question"]')).toHaveAttribute('data-tone', 'needs-me');
    expect(card).toHaveAttribute('data-open-question', 'true');
    expect(within(card).getByText('Urgent')).toBeInTheDocument();
    expect(within(cardNamed('Quiet one')).queryByText('Low')).not.toBeInTheDocument();
  });

  it('[web-033] hides the project when only one project shows', async () => {
    world.projects = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Home' }];
    world.features = [...world.features, 'projects'];
    await world.seed({ id: 't1', title: 'Solo', status: 'todo' });
    openBoard();

    const card = cardNamed(await findTitle('Solo'));
    expect(within(card).queryByText('Home')).not.toBeInTheDocument();
  });

  it('[web-034] a card has two Tab stops, its title and its grip, and no button to edit it', async () => {
    await world.seed({ id: 't1', title: 'First', status: 'todo' });
    await world.seed({ id: 't2', title: 'Second', status: 'todo' });
    await world.seed({ id: 't3', title: 'Third', status: 'todo' });
    const { user } = openBoard();

    await findTitle('First');
    await findTitle('Second');
    await findTitle('Third');
    act(() => screen.getByRole('link', { name: 'First' }).focus());
    for (const next of [
      screen.getByRole('button', { name: 'Move First' }),
      screen.getByRole('link', { name: 'Second' }),
      screen.getByRole('button', { name: 'Move Second' }),
      screen.getByRole('link', { name: 'Third' }),
    ]) {
      await user.tab();
      expect(next).toHaveFocus();
    }
    for (const name of ['Change icon', 'Change labels', 'Card actions']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});

describe('pinned machine', () => {
  const DIRECTORY = '4f8d9a50-0000-4000-8000-000000000001';
  const LAPTOP_SEEN = isoAt(-hours(3));

  const seedPinned = async (): Promise<void> => {
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: LAPTOP_SEEN }];
    await world.seed({
      id: 'p1',
      title: 'Needs the laptop',
      status: 'todo',
      overrides: { machine: 'laptop', directoryId: DIRECTORY },
    });
    await world.seed({
      id: 'p2',
      title: 'Any machine',
      status: 'todo',
      overrides: { machine: null },
    });
  };

  it('[web-033] a card pinned to an offline machine shows the red offline mark and a tooltip, and nothing else changes', async () => {
    world.features = [...world.features, 'machine-presence'];
    world.onlineWithinSeconds = 270;
    await seedPinned();
    const { user } = openBoard();

    const card = cardNamed(await findTitle('Needs the laptop'));
    const mark = await within(card).findByRole('img', { name: 'offline' });
    const chip = mark.closest<HTMLElement>('[data-offline]');
    if (chip === null) throw new Error('no machine chip');
    expect(chip).toHaveTextContent('laptop is offline');
    expect(chip).toHaveAttribute('tabindex', '0');
    const described = document.getElementById(chip.getAttribute('aria-describedby') ?? '');
    expect(described).toHaveTextContent(
      'laptop is offline, last seen 3 h ago. This task waits for it.',
    );
    expect(card).not.toHaveAttribute('data-open-question');

    await user.hover(chip);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'laptop is offline, last seen 3 h ago. This task waits for it.',
    );
    expect(within(cardNamed('Any machine')).queryByRole('img', { name: 'offline' })).toBeNull();
  });

  it('[web-029] a click on the offline chip does not open the task', async () => {
    world.features = [...world.features, 'machine-presence'];
    world.onlineWithinSeconds = 270;
    await seedPinned();
    const { user, router } = openBoard();
    const mark = await within(cardNamed(await findTitle('Needs the laptop'))).findByRole('img', {
      name: 'offline',
    });

    await user.click(mark);

    expect(router.state.location.pathname).toBe('/');
  });

  it('[web-033] a pinned card says nothing about its machine when the server has no machine presence', async () => {
    await seedPinned();
    openBoard();
    const card = cardNamed(await findTitle('Needs the laptop'));
    expect(within(card).queryByText(/laptop is offline/)).not.toBeInTheDocument();
    expect(within(card).queryByRole('img', { name: 'offline' })).toBeNull();
    expect(world.machineQueries.length).toBeGreaterThan(0);
    expect(world.machineQueries.some((query) => query.includes('withPresence'))).toBe(false);
  });

  const seedLaptopTask = () =>
    world.seed({
      id: 'p1',
      title: 'Needs the laptop',
      status: 'todo',
      overrides: { machine: 'laptop', directoryId: DIRECTORY },
    });

  const openWithPresence = () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FROZEN_NOW);
    vi.stubGlobal('fetch', world.fetch);
    return renderApp({ check: world.check });
  };

  it('[web-033] an idle machine that keeps checking in stays online while the stream is open and time passes', async () => {
    world.features = [...world.features, 'machine-presence'];
    world.onlineWithinSeconds = 270;
    world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
    await seedLaptopTask();
    openWithPresence();

    const card = cardNamed(await findTitle('Needs the laptop'));
    await waitFor(() => expect(world.eventStreamsOpened).toBeGreaterThan(0));
    const listsBefore = world.machineQueries.length;
    await act(async () => void (await vi.advanceTimersByTimeAsync(minutes(10))));

    expect(world.machineQueries.length).toBeGreaterThan(listsBefore);
    expect(world.machineQueries.every((query) => query.includes('withPresence=true'))).toBe(true);
    expect(within(card).queryByRole('img', { name: 'offline' })).toBeNull();
  });

  it('[web-033] a machine whose last sighting goes stale turns offline while the stream is open', async () => {
    world.features = [...world.features, 'machine-presence'];
    world.onlineWithinSeconds = 270;
    world.machines = [{ name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(2)) }];
    await seedLaptopTask();
    openWithPresence();

    const card = cardNamed(await findTitle('Needs the laptop'));
    await waitFor(() => expect(world.eventStreamsOpened).toBeGreaterThan(0));
    expect(within(card).queryByRole('img', { name: 'offline' })).toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(minutes(6))));

    expect(await within(card).findByRole('img', { name: 'offline' })).toBeInTheDocument();
  });
});

describe('needs me', () => {
  it('[web-031] offers Move merged to Done (n) for cards whose PRs are all merged', async () => {
    const merged = { id: 'pr', pr: await sealPr(), state: 'merged' as const };
    await world.seed({
      id: 'n1',
      title: 'Merged one',
      status: 'needs-me',
      overrides: { prs: [merged] },
    });
    await world.seed({
      id: 'n2',
      title: 'Merged two',
      status: 'needs-me',
      overrides: { prs: [merged] },
    });
    await world.seed({
      id: 'n3',
      title: 'Still open',
      status: 'needs-me',
      overrides: { prs: [{ ...merged, state: 'open' }] },
    });
    const { user } = openBoard();

    await findTitle('Merged one');
    await user.click(screen.getByRole('button', { name: 'Move merged to Done (2)' }));

    await waitFor(() => expect(world.doneIds.sort()).toEqual(['n1', 'n2']));
    await waitFor(() => expect(cardsIn(columnNamed(COLUMN.done))).toHaveLength(2));
    expect(screen.queryByRole('button', { name: /Move merged to Done/ })).not.toBeInTheDocument();
  });

  const MERGED_REFUSED =
    "Couldn't move Merged one to Done. It is running: wait until it reports back.";
  const DRAG_REFUSED = "Couldn't move Mover. It is running: wait until it reports back.";

  it('[web-230] a refused Move merged to Done puts the card back and names it in a notice that Dismiss removes, and its toast leaves by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const merged = { id: 'pr', pr: await sealPr(), state: 'merged' as const };
    await world.seed({
      id: 'n1',
      title: 'Merged one',
      status: 'needs-me',
      overrides: { prs: [merged] },
    });
    world.refusedMoves = 'The task changed.';
    const { user } = openBoard();
    await findTitle('Merged one');
    await user.click(screen.getByRole('button', { name: 'Move merged to Done (1)' }));

    const notice = await inPlace(/move Merged one to Done\./);
    const box = notice.closest('[data-tone="danger"]') as HTMLElement;
    expect(box).toHaveAttribute('role', 'alert');
    expect(box).toHaveTextContent(MERGED_REFUSED);
    expect(cardsIn(columnNamed(COLUMN.needsMe))).toEqual(['Merged one']);
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(toastOf()).toHaveTextContent(MERGED_REFUSED);

    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    await user.click(within(box).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  const takenBack = 'Taken back from mac: no sign of life for 20 minutes.';
  const seedServerNote = (id: string, title: string, serverText: string) =>
    world.seed({
      id,
      title,
      status: 'needs-me',
      overrides: {
        lastNote: {
          createdAt: isoAt(-minutes(5)),
          preview: null,
          author: 'server',
          kind: 'event',
          serverText,
        },
      },
    });

  it('[web-501] a card whose task the server took back says so in red, and no other server note shows on a card', async () => {
    world.features = ['server-note-text'];
    await seedServerNote('gone', 'Lost its worker', takenBack);
    await seedServerNote('dragged', 'Only moved', 'Moved from todo to needs-me.');
    openBoard();

    const reason = await screen.findByText(takenBack);
    expect(reason.closest('[data-reason="failure"]')).toHaveAttribute('data-tone', 'danger');
    expect(screen.queryByText('Moved from todo to needs-me.')).not.toBeInTheDocument();
  });

  it('[web-501] sends no new key and shows no reason against a server without server note text', async () => {
    await seedServerNote('gone', 'Lost its worker', takenBack);
    openBoard();

    expect(await screen.findByText('Lost its worker')).toBeInTheDocument();
    expect(world.listQueries.some((query) => query.includes('withServerNote'))).toBe(false);
    expect(screen.queryByText(takenBack)).not.toBeInTheDocument();
  });

  it('[web-311] with the list failing, a refused Move merged to Done keeps the refresh warning beside the danger notice', async () => {
    const merged = { id: 'pr', pr: await sealPr(), state: 'merged' as const };
    await world.seed({
      id: 'n1',
      title: 'Merged one',
      status: 'needs-me',
      overrides: { prs: [merged] },
    });
    const { user } = openBoard();
    await findTitle('Merged one');
    world.listStatus = 503;
    await act(async () => world.push('changed'));
    await findStatusNotice();

    world.refusedMoves = 'The task changed.';
    await user.click(screen.getByRole('button', { name: 'Move merged to Done (1)' }));

    await inPlace(/move Merged one to Done\./);
    expect(statusNotice()).toHaveTextContent(/could not refresh/i);
    expect(cardsIn(columnNamed(COLUMN.needsMe))).toEqual(['Merged one']);
  });

  it('[web-230] a refused drag puts the card back and says why on it and in the toast', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    world.refusedMoves = 'The task changed.';
    openBoard();
    await findTitle('Mover');

    await dragCard(cardNamed('Mover'), columnNamed(COLUMN.done));

    const notice = await inPlace(/move Mover\./);
    expect(cardNamed('Mover')).toContainElement(notice);
    expect(notice).toHaveTextContent(DRAG_REFUSED);
    expect(toastOf()).toHaveTextContent(DRAG_REFUSED);
    await waitFor(() => expect(cardsIn(columnNamed(COLUMN.todo))).toEqual(['Mover']));
  });

  it('[web-031] hides the button when no card has merged PRs', async () => {
    await world.seed({ id: 'n1', title: 'Plain', status: 'needs-me' });
    openBoard();

    await findTitle('Plain');
    expect(screen.queryByRole('button', { name: /Move merged to Done/ })).not.toBeInTheDocument();
  });
});

const statusNotice = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[role="status"][data-tone]');

const findStatusNotice = (): Promise<HTMLElement> =>
  waitFor(() => {
    const notice = statusNotice();
    if (notice === null) throw new Error('no status notice');
    return notice;
  });

describe('CLI banner', () => {
  it('[web-032] names each machine whose CLI is no longer accepted', async () => {
    world.machines = [
      { name: 'old-laptop', clientStatus: 'incompatible' },
      { name: 'fine-box', clientStatus: 'current' },
      { name: 'gone-box', clientStatus: 'incompatible', revokedAt: isoAt(-hours(1)) },
    ];
    openBoard();

    const banner = await findStatusNotice();
    expect(banner).toHaveTextContent('old-laptop');
    expect(banner).toHaveTextContent('no longer accepted');
    expect(banner).not.toHaveTextContent('fine-box');
    expect(banner).not.toHaveTextContent('gone-box');
  });
});

describe('live updates', () => {
  it('[web-028] a changed event from the stream refreshes the board', async () => {
    openBoard();
    await screen.findByRole('region', { name: COLUMN.todo });

    await world.seed({ id: 'late', title: 'Arrived live', status: 'todo' });
    await waitFor(() =>
      expect(world.fetch.mock.calls.some(([url]) => String(url).includes('events'))).toBe(true),
    );
    await act(async () => world.push('changed'));

    expect(await screen.findByRole('link', { name: 'Arrived live' })).toBeInTheDocument();
  });

  it('[web-028] with the stream down the board polls and shows what changed', async () => {
    world.eventsStatus = 503;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    openBoard();
    await screen.findByRole('region', { name: COLUMN.todo });

    await world.seed({ id: 'late', title: 'Arrived by polling', status: 'todo' });
    await act(async () => void (await vi.advanceTimersByTimeAsync(POLL_MS + 500)));

    expect(await screen.findByRole('link', { name: 'Arrived by polling' })).toBeInTheDocument();
  });

  it('[web-028] a failed refresh keeps the stale cards and shows a warning', async () => {
    await world.seed({ id: 's1', title: 'Stale card', status: 'todo' });
    openBoard();
    await findTitle('Stale card');
    expect(statusNotice()).toBeNull();

    world.listStatus = 503;
    await act(async () => world.push('changed'));

    const warning = await findStatusNotice();
    expect(warning).toHaveAttribute('data-tone', 'warn');
    expect(warning).toHaveTextContent(/could not refresh/i);
    expect(screen.getByRole('link', { name: 'Stale card' })).toBeInTheDocument();
  });

  it('[web-028] the warning goes away when a refresh works again', async () => {
    await world.seed({ id: 's1', title: 'Stale card', status: 'todo' });
    openBoard();
    await findTitle('Stale card');
    world.listStatus = 503;
    await act(async () => world.push('changed'));
    await findStatusNotice();

    world.listStatus = 200;
    await act(async () => world.push('changed'));

    await waitFor(() => expect(statusNotice()).toBeNull());
  });
});

const trackOf = (column: HTMLElement): HTMLElement => {
  const track = column.closest<HTMLElement>('[data-width]');
  if (track === null) throw new Error('column has no track');
  return track;
};

const STORED_STATES = 'ab:device:board-columns';

describe('width states', () => {
  const stored = (): unknown => JSON.parse(localStorage.getItem(STORED_STATES) ?? 'null');

  it('[web-495] every column has its two buttons and a first visit keeps nothing', async () => {
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    openBoard();

    await findTitle('Waiting on CI');
    for (const name of [
      'Full width Backlog',
      'Narrow Todo',
      'Narrow Running',
      'Narrow Needs me',
      'Full width Done',
      'Collapse Backlog',
      'Collapse Todo',
      'Collapse Running',
      'Collapse Needs me',
      'Collapse Done',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getAllByRole('button', { name: /^(Narrow|Full width|Collapse) / })).toHaveLength(
      10,
    );
    expect(trackOf(columnNamed(COLUMN.backlog))).toHaveAttribute('data-width', 'slice');
    expect(trackOf(columnNamed(COLUMN.todo))).toHaveAttribute('data-width', 'full');
    expect(trackOf(columnNamed(COLUMN.done))).toHaveAttribute('data-width', 'slice');
    expect(localStorage.getItem(STORED_STATES)).toBeNull();
  });

  it('[web-108] a collapsed column becomes a bar that opens to its last width, and the choice survives a reload', async () => {
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    const first = openBoard();
    await findTitle('To do');

    await first.user.click(screen.getByRole('button', { name: 'Collapse Done' }));

    const bar = screen.getByRole('button', { name: 'Open Done' });
    expect(bar).toHaveFocus();
    expect(bar).toHaveAccessibleDescription('Done: 1 task');
    expect(screen.queryByRole('region', { name: COLUMN.done })).not.toBeInTheDocument();
    expect(stored()).toMatchObject({ done: 'rail', restore: { done: 'slice' } });
    first.unmount();

    const second = openBoard();
    await findTitle('To do');
    await second.user.click(screen.getByRole('button', { name: 'Open Done' }));
    expect(trackOf(columnNamed(COLUMN.done))).toHaveAttribute('data-width', 'slice');
    expect(document.activeElement).toBe(columnNamed(COLUMN.done).querySelector('.rumo-col-head'));
  });

  it('[web-495] the width button switches between full and half-hidden', async () => {
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    const { user } = openBoard();
    await findTitle('To do');

    await user.click(screen.getByRole('button', { name: 'Narrow Todo' }));
    expect(trackOf(columnNamed(COLUMN.todo))).toHaveAttribute('data-width', 'slice');
    await user.click(screen.getByRole('button', { name: 'Full width Todo' }));
    expect(trackOf(columnNamed(COLUMN.todo))).toHaveAttribute('data-width', 'full');
  });

  it('[web-108] a bar of two boxes names both and counts what each holds', async () => {
    await world.seed({ id: 'b1', title: 'Parked', status: 'backlog' });
    await world.seed({
      id: 'p1',
      title: 'Proposed one',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await world.seed({ id: 'r1', title: 'Running now', status: 'running' });
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    world.features = [...world.features, 'proposal-seen'];
    const { user } = openBoard();
    await findTitle('Running now');

    await user.click(screen.getByRole('button', { name: 'Collapse Backlog' }));
    await user.click(screen.getByRole('button', { name: 'Collapse Running' }));

    expect(
      screen.getByRole('button', { name: 'Open Proposals and Backlog' }),
    ).toHaveAccessibleDescription(/^Proposals: 1 task.*; Backlog: 1 task$/);
    const bar = screen.getByRole('button', { name: 'Open Proposals and Backlog' });
    expect(within(bar).getByText('1', { selector: '.rumo-rail-unseen' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open Running and Waiting' }),
    ).toHaveAccessibleDescription('Running: 1 task; Waiting: 1 task');
    expect(screen.queryByRole('region', { name: COLUMN.waiting })).not.toBeInTheDocument();
  });

  it('[web-108] the Needs me bar keeps its tint only while it holds tasks', async () => {
    await world.seed({ id: 'n1', title: 'Needs a look', status: 'needs-me' });
    localStorage.setItem(STORED_STATES, JSON.stringify({ needsMe: 'rail', running: 'rail' }));
    openBoard();

    const bar = await screen.findByRole('button', { name: 'Open Needs me' });
    expect(bar).toHaveAttribute('data-tinted', 'true');
    expect(screen.getByRole('button', { name: 'Open Running' })).not.toHaveAttribute('data-tinted');
  });

  it('[web-495] two readers of the column store show the same value at once', async () => {
    const reader = () => renderHook(() => useColumnStates());
    const one = reader();
    const other = reader();

    act(() => one.result.current.set('done', 'full'));

    expect(other.result.current.states.done).toBe('full');
    expect(stored()).toMatchObject({ done: 'full' });
  });

  it('[web-108] a first tap on a slice opens it without following the card and a tap elsewhere closes it', async () => {
    media.coarse = true;
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    const { user } = openBoard();
    await findTitle('Finished');
    const track = trackOf(columnNamed(COLUMN.done));
    expect(track).not.toHaveAttribute('data-open');

    await user.click(screen.getByRole('link', { name: 'Finished' }));
    expect(track).toHaveAttribute('data-open', 'true');
    expect(columnNamed(COLUMN.done)).toBeInTheDocument();

    await user.click(document.body);
    expect(track).not.toHaveAttribute('data-open');

    await user.click(screen.getByRole('link', { name: 'Finished' }));
    await user.click(screen.getByRole('link', { name: 'Finished' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: COLUMN.done })).not.toBeInTheDocument(),
    );
  });
});

describe('closed tasks', () => {
  const closedReads = (): number =>
    world.listQueries.filter((query) => query.includes('closed=true')).length;

  const seedClosed = async (): Promise<void> => {
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    await world.seed({
      id: 'c1',
      title: 'Closed first',
      status: 'done',
      overrides: { closed: true, updatedAt: isoAt(-hours(3)) },
    });
    await world.seed({
      id: 'c2',
      title: 'Closed last',
      status: 'needs-me',
      overrides: { closed: true, openQuestion: true, updatedAt: isoAt(-hours(2)) },
    });
  };

  it('[web-497] are asked for once to count them while Closed is a bar, and opening it lists them newest first', async () => {
    await seedClosed();
    const { user } = openBoard();
    await findTitle('To do');
    const bar = screen.getByRole('button', { name: 'Open Closed' });
    await waitFor(() => expect(bar).toHaveAccessibleDescription('Closed: 2 tasks'));
    expect(closedReads()).toBe(1);

    await user.click(bar);

    await findTitle('Closed last');
    expect(cardsIn(columnNamed(COLUMN.closed))).toEqual(['Closed last', 'Closed first']);
    expect(columnNamed(COLUMN.closed)).toHaveAttribute('aria-label', 'Closed 2');
    expect(cardNamed('Closed last')).not.toHaveAttribute('data-open-question');
    expect(cardsIn(columnNamed(COLUMN.needsMe))).toEqual([]);
  });

  it('[web-497] on a phone are counted on the section before it is opened', async () => {
    media.phone = true;
    await seedClosed();
    localStorage.setItem(STORED_STATES, JSON.stringify({ closed: 'full' }));
    const { user } = openBoard();
    await findTitle('To do');
    await waitFor(() =>
      expect(columnNamed(COLUMN.closed)).toHaveAttribute('aria-label', 'Closed 2'),
    );
    expect(closedReads()).toBe(1);

    await user.click(screen.getByRole('button', { name: /^Closed/, expanded: false }));

    await findTitle('Closed last');
  });

  it('[web-497] neither leave Closed by a drag nor take a drop', async () => {
    await seedClosed();
    localStorage.setItem(STORED_STATES, JSON.stringify({ closed: 'full' }));
    openBoard();
    await findTitle('Closed first');

    await dragCard(cardNamed('Closed first'), columnNamed(COLUMN.todo));
    await dragCard(cardNamed('To do'), columnNamed(COLUMN.closed));
    await settleAfterDrag();

    expect(world.moves).toHaveLength(0);
  });

  it('[web-497] that cannot be loaded say so in their column, with a way to try again', async () => {
    await seedClosed();
    const { user } = openBoard();
    await findTitle('To do');
    world.listStatus = 503;

    await user.click(screen.getByRole('button', { name: 'Open Closed' }));

    const failed = await screen.findByText(
      'The closed tasks could not be loaded.',
      {},
      { timeout: 10_000 },
    );
    expect(columnNamed(COLUMN.closed)).toContainElement(failed);
    expect(columnNamed(COLUMN.closed)).toHaveAttribute('aria-label', 'Closed 2');
    world.listStatus = 200;
    await user.click(
      within(columnNamed(COLUMN.closed)).getByRole('button', { name: /again|retry/i }),
    );
    await findTitle('Closed last');
  });
  it('[web-497] that one of several servers cannot load name that server and keep the others', async () => {
    const { user, b } = await openTwoServers(
      '/',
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
    await findTitle('On A');

    await user.click(screen.getByRole('button', { name: 'Open Closed' }));

    const failed = await screen.findByText(
      'The closed tasks of Server B could not be loaded.',
      {},
      { timeout: 10_000 },
    );
    const closed = columnNamed(COLUMN.closed);
    expect(closed).toContainElement(failed);
    expect(within(closed).getAllByRole('alert')).toHaveLength(1);
    expect(cardNamed(await findTitle('Shut on A'))).toBeVisible();

    b.failing.delete('closed-list');
    await user.click(within(closed).getByRole('button', { name: 'Try again' }));

    await findTitle('Shut on B');
    expect(failed).not.toBeInTheDocument();
  });
});

describe('proposals on the board', () => {
  it('[web-498] a proposal shows in its box and only Todo takes it, while a parked task moves', async () => {
    await world.seed({
      id: 'p1',
      title: 'Proposed one',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await world.seed({ id: 'b1', title: 'Parked', status: 'backlog' });
    openBoard();
    await findTitle('Parked');

    await dragCard(cardNamed('Proposed one'), columnNamed(COLUMN.done));
    expect(world.moves).toHaveLength(0);
    await dragCard(cardNamed('Parked'), columnNamed(COLUMN.proposals));
    expect(world.moves).toHaveLength(0);

    await dragCard(cardNamed('Parked'), columnNamed(COLUMN.todo));
    await waitFor(() => expect(world.moves[0]).toMatchObject({ id: 'b1', status: 'todo' }));
    await settleAfterDrag();
  });

  it('[web-498] the empty Backlog box opens New task with When set to Backlog', async () => {
    world = new TaskWorld({ session: 'not-required' });
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    const { user } = openBoard();
    await findTitle('To do');

    await user.click(screen.getByRole('button', { name: 'New task in Backlog' }));

    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByRole('radio', { name: 'Backlog' })).toBeChecked();
  });

  it('[web-031] Move merged to Done is the first thing in Needs me', async () => {
    await world.seed({
      id: 'n1',
      title: 'Merged one',
      status: 'needs-me',
      overrides: { prs: [{ id: 'pr1', pr: await sealPr(), state: 'merged' }] },
    });
    openBoard();
    await findTitle('Merged one');

    const button = screen.getByRole('button', { name: 'Move merged to Done (1)' });
    expect(button.parentElement?.firstElementChild).toBe(button);
    expect(columnNamed(COLUMN.needsMe)).toContainElement(button);
  });
});

describe('opening a card', () => {
  const body = (title: string): HTMLElement => cardNamed(title);

  const location = (router: { state: { location: { pathname: string } } }): string =>
    router.state.location.pathname;

  const settled = (ms = 20): Promise<void> =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });

  it('[web-029] a click on the card body opens the task, in a drag-ready column and in Running', async () => {
    await world.seed({ id: 't1', title: 'Queued', status: 'todo' });
    await world.seed({ id: 'r1', title: 'Busy', status: 'running' });
    const { user, router } = openBoard();
    await findTitle('Queued');
    columnNamed(COLUMN.todo).setAttribute('tabindex', '0');

    await user.click(body('Queued'));
    await waitFor(() => expect(location(router)).toBe('/tasks/t1'));
    await act(() => router.navigate('/'));
    await findTitle('Busy');

    await user.click(body('Busy'));
    await waitFor(() => expect(location(router)).toBe('/tasks/r1'));
  });

  it('[web-029] a Ctrl-click on the card body does not replace the board', async () => {
    await world.seed({ id: 't1', title: 'Queued', status: 'todo' });
    const { router } = openBoard();
    await findTitle('Queued');

    fireEvent.click(body('Queued'), { ctrlKey: true });
    await settled();

    expect(location(router)).toBe('/');
  });

  it('[web-029] a drag moves the card and the click that follows the drop opens nothing', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    const { router } = openBoard();
    await findTitle('Mover');

    await dragCard(cardNamed('Mover'), columnNamed(COLUMN.done));
    await settled(80);
    fireEvent.click(body('Mover'));
    await waitFor(() => expect(world.moves).toHaveLength(1));
    await settled();

    expect(location(router)).toBe('/');
  });
});

describe('drag and drop', () => {
  it('[web-029] dragging a card to another column moves it and the server keeps the move', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    await world.seed({ id: 'd1', title: 'Done one', status: 'done' });
    openBoard();
    await findTitle('Mover');

    await dragCard(cardNamed('Mover'), columnNamed(COLUMN.done));

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toEqual({ id: 't1', status: 'done' });
    await waitFor(() => expect(cardsIn(columnNamed(COLUMN.done))).toEqual(['Done one', 'Mover']));
  });

  it('[web-029] a card dropped on an empty box lands in that column', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    openBoard();
    await findTitle('Mover');

    await dragCard(cardNamed('Mover'), columnNamed(COLUMN.needsMe));

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toMatchObject({ id: 't1', status: 'needs-me' });
    await waitFor(() => expect(cardsIn(columnNamed(COLUMN.needsMe))).toEqual(['Mover']));
  });

  it('[web-029] dropping on the top half of a card puts the card before it', async () => {
    for (const [id, title] of [
      ['t1', 'One'],
      ['t2', 'Two'],
      ['t3', 'Three'],
    ] as const) {
      await world.seed({ id, title, status: 'todo' });
    }
    openBoard();
    await findTitle('Three');

    await dragCard(cardNamed('Three'), cardNamed('One'), { at: 'top' });

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toMatchObject({ id: 't3', status: 'todo', beforeId: 't1' });
    await waitFor(() => expect(cardsIn(columnNamed(COLUMN.todo))).toEqual(['Three', 'One', 'Two']));
  });

  it('[web-029] a release right behind the move lands where the pointer is', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    openBoard();
    await findTitle('Mover');

    await dragCard(cardNamed('Mover'), columnNamed(COLUMN.done), { atOnce: true });

    await waitFor(() => expect(world.moves.map((move) => move.status)).toEqual(['done']));
  });

  it('[web-029] Running and Waiting refuse drops', async () => {
    await world.seed({ id: 't1', title: 'Stays put', status: 'todo' });
    await world.seed({ id: 'w1', title: 'Parked', status: 'waiting' });
    openBoard();
    await findTitle('Stays put');

    await dragCard(cardNamed('Stays put'), columnNamed(COLUMN.running));
    await dragCard(cardNamed('Stays put'), columnNamed(COLUMN.waiting));

    expect(world.moves).toHaveLength(0);
    expect(cardsIn(columnNamed(COLUMN.todo))).toEqual(['Stays put']);
  });

  it('[web-029] a card in Running cannot be dragged away', async () => {
    await world.seed({ id: 'r1', title: 'Busy', status: 'running' });
    openBoard();
    await findTitle('Busy');

    await dragCard(cardNamed('Busy'), columnNamed(COLUMN.done));

    expect(world.moves).toHaveLength(0);
  });

  it('[web-029] a touch drag after a hold moves a card between columns', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await world.seed({ id: 't1', title: 'Touch mover', status: 'todo' });
    openBoard();
    await findTitle('Touch mover');

    await dragCard(cardNamed('Touch mover'), columnNamed(COLUMN.done), { kind: 'touch' });

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toMatchObject({ id: 't1', status: 'done' });
  });

  it('[web-029] a touch that moves before the hold ends does not start a drag', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await world.seed({ id: 't1', title: 'Scroller', status: 'todo' });
    openBoard();
    await findTitle('Scroller');
    const card = cardNamed('Scroller');
    const { fireEvent } = await import('@testing-library/react');

    fireEvent.pointerDown(card, {
      pointerId: 3,
      isPrimary: true,
      button: 0,
      pointerType: 'touch',
      clientX: 10,
      clientY: 60,
    });
    fireEvent.pointerMove(document, {
      pointerId: 3,
      isPrimary: true,
      pointerType: 'touch',
      clientX: 10,
      clientY: 200,
    });
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    fireEvent.pointerUp(document, {
      pointerId: 3,
      isPrimary: true,
      pointerType: 'touch',
      clientX: 310,
      clientY: 100,
    });

    expect(world.moves).toHaveLength(0);
  });

  it('[web-029] Todo, Needs me and Done bars take drops and the Running bar refuses them', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    localStorage.setItem(
      STORED_STATES,
      JSON.stringify({ needsMe: 'rail', done: 'rail', running: 'rail' }),
    );
    openBoard();
    await findTitle('Mover');

    await dragCard(cardNamed('Mover'), screen.getByRole('button', { name: 'Open Running' }));
    expect(world.moves).toHaveLength(0);

    await dragCard(cardNamed('Mover'), screen.getByRole('button', { name: 'Open Needs me' }));
    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toMatchObject({ id: 't1', status: 'needs-me' });
  });
});

const findTitle = async (title: string): Promise<string> => {
  await screen.findByRole('link', { name: title });
  return title;
};

const sealPr = async (): Promise<string> => {
  const { seal } = await import('@rumo/sealing');
  return seal(await OWNER_KEYS, bindings.pr('any'), 'https://example.test/pr/1');
};

export { FROZEN_NOW };
