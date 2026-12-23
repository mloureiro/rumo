import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { seal } from '@rumo/sealing';
import { bindings } from '@rumo/sealing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { cardNamed, cardsIn, columnNamed, dragCard, installBoardLayout } from './board-drag.js';
import { inPlace, toastOf } from './page-helpers.js';
import { renderApp } from './render.js';
import { TaskWorld } from './task-world.js';

const COLUMN = {
  waiting: /^waiting/i,
  todo: /^todo/i,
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

describe('the proposals of a card', () => {
  it('[web-459] [web-460] the card links to Backlog with its count, and following the mark does not open the card', async () => {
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

    await user.click(await screen.findByRole('link', { name: '2 proposed, open Backlog' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/backlog'));
  });
});

describe('columns and counts', () => {
  it('[web-027] the board shows the tracks Todo, Running over Waiting, Needs me and Done with counts and no Backlog', async () => {
    await world.seed({ id: 'b1', title: 'In backlog', status: 'backlog' });
    await world.seed({ id: 'b2', title: 'Also backlog', status: 'backlog' });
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
    expect(regions).toEqual(['Todo 1', 'Running 1', 'Waiting 1', 'Needs me 1', 'Done 1']);
    expect(columnNamed(COLUMN.waiting).parentElement).toBe(
      columnNamed(COLUMN.running).parentElement,
    );
    expect(columnNamed(COLUMN.todo).parentElement).not.toBe(
      columnNamed(COLUMN.running).parentElement,
    );
    expect(screen.queryByRole('link', { name: 'In backlog' })).not.toBeInTheDocument();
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

  it('[web-027] on a phone the sections run Needs me, Running, Waiting, Todo, Done and Done is collapsed on every visit', async () => {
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
    expect(names()).toEqual(['Needs me 1', 'Running 1', 'Waiting 1', 'Todo 1', 'Done 1']);
    const done = screen.getByRole('button', { name: /^Done/ });
    expect(done).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Finished' })).not.toBeInTheDocument();
    expect(document.querySelector('.rumo-board-sections')).not.toHaveAttribute('tabindex');

    await first.user.click(done);
    expect(done).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Finished' })).toBeInTheDocument();
    first.unmount();

    openBoard();
    await screen.findByRole('link', { name: 'Needs a look' });
    expect(screen.getByRole('button', { name: /^Done/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('[web-109] on a phone Waiting is left out while nothing waits', async () => {
    media.phone = true;
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    openBoard();

    await screen.findByRole('link', { name: 'To do' });
    expect(
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-label')),
    ).toEqual(['Needs me 0', 'Running 0', 'Todo 1', 'Done 0']);
  });

  it('[web-027] a tablet shows the full columns in the desktop order and scrolls sideways', async () => {
    media.width = 800;
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    openBoard();

    await screen.findByRole('link', { name: 'To do' });
    expect(
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-label')),
    ).toEqual(['Board', 'Todo 1', 'Running 0', 'Waiting 1', 'Needs me 0', 'Done 0']);
    expect(screen.getByRole('region', { name: 'Board' })).toHaveAttribute('tabindex', '0');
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

  it('[web-033] a running card shows icon, title, tags, machine, PR icons, project and when it was last active', async () => {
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
    expect(within(card).getByText('active 3 min ago')).toBeInTheDocument();
    expect(within(card).getByText('laptop · deep')).toBeInTheDocument();
    expect(within(card).getByText('infra')).toBeInTheDocument();
    expect(await within(card).findByText('Home')).toBeInTheDocument();
    expect(within(card).queryByText('Waiting for the build')).not.toBeInTheDocument();
  });

  it('[web-120] only a live running card marks its time slot to pulse, with the text in its own element', async () => {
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
      cardNamed(await findTitle(title)).querySelector('.rumo-card-when');
    const alive = await slotOf('Alive');
    expect(alive).toHaveAttribute('data-pulse', 'true');
    expect(alive?.querySelector('.rumo-card-when-text')).toHaveTextContent('active 3 min ago');
    expect(await slotOf('Winding down')).not.toHaveAttribute('data-pulse');
    expect(await slotOf('Queued')).not.toHaveAttribute('data-pulse');
  });

  it('[web-033] a Needs me card shows its last message and a question edge, and urgent and high badges come first', async () => {
    await world.seed({
      id: 'n1',
      title: 'Pick a colour',
      status: 'needs-me',
      note: 'Which colour should the badge use?',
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
    expect(within(card).getByText('Which colour should the badge use?')).toBeInTheDocument();
    expect(within(card).getByText('Question')).toBeInTheDocument();
    expect(card).toHaveAttribute('data-open-question', 'true');
    expect(card.firstElementChild).toHaveTextContent('Urgent');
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

  it('[web-034] a card is one Tab stop: the title link, with no button to edit it', async () => {
    await world.seed({ id: 't1', title: 'First', status: 'todo' });
    await world.seed({ id: 't2', title: 'Second', status: 'todo' });
    await world.seed({ id: 't3', title: 'Third', status: 'todo' });
    const { user } = openBoard();

    await findTitle('First');
    await findTitle('Second');
    await findTitle('Third');
    act(() => screen.getByRole('link', { name: 'First' }).focus());
    await user.tab();
    expect(screen.getByRole('link', { name: 'Second' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('link', { name: 'Third' })).toHaveFocus();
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
    expect(chip).toHaveTextContent('laptop');
    expect(chip).toHaveAttribute('tabindex', '0');
    const described = document.getElementById(chip.getAttribute('aria-describedby') ?? '');
    expect(described).toHaveTextContent(
      'laptop is offline, last seen 3 h ago. This task waits for it.',
    );
    expect(within(card).queryByText('queued')).toBeInTheDocument();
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

  it('[web-033] a pinned card shows its machine with no mark when the server has no machine presence', async () => {
    await seedPinned();
    openBoard();
    const card = cardNamed(await findTitle('Needs the laptop'));
    expect(within(card).getByText('laptop')).toBeInTheDocument();
    expect(within(card).queryByRole('img', { name: 'offline' })).toBeNull();
    expect(within(cardNamed('Any machine')).queryByText('laptop')).toBeNull();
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
    await within(card).findByText('laptop');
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
    await within(card).findByText('laptop');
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

  it('[web-230] a refused drag puts the card back and names it in the board notice and in the toast', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    world.refusedMoves = 'The task changed.';
    openBoard();
    await findTitle('Mover');

    await dragCard(cardNamed('Mover'), columnNamed(COLUMN.done));

    const notice = await inPlace(/move Mover\./);
    const box = notice.closest('[data-tone="danger"]') as HTMLElement;
    expect(box).toHaveTextContent(DRAG_REFUSED);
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
  it('[web-108] every column but Waiting has a width control and a fresh device shows Done as a slice', async () => {
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    openBoard();

    await findTitle('Waiting on CI');
    for (const name of [
      'Todo column width',
      'Running and Waiting width',
      'Needs me column width',
      'Done column width',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getAllByRole('button', { name: /width$/ })).toHaveLength(4);
    expect(
      within(columnNamed(COLUMN.waiting)).queryByRole('button', { name: /width$/ }),
    ).not.toBeInTheDocument();
    expect(trackOf(columnNamed(COLUMN.todo))).toHaveAttribute('data-width', 'full');
    expect(trackOf(columnNamed(COLUMN.done))).toHaveAttribute('data-width', 'slice');
    expect(localStorage.getItem(STORED_STATES)).toBeNull();
  });

  it('[web-108] hiding a column leaves a rail that restores the previous state and the choice survives a reload', async () => {
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    const first = openBoard();
    await findTitle('To do');

    await first.user.click(screen.getByRole('button', { name: 'Done column width' }));
    expect(
      await screen.findByRole('menuitemradio', { name: 'Slice, opens on hover' }),
    ).toBeChecked();
    expect(await screen.findByText('Remembered on this device.')).toBeInTheDocument();
    await first.user.click(await screen.findByRole('menuitemradio', { name: 'Hidden' }));

    const rail = await screen.findByRole('button', { name: 'Show the Done column, 1 task' });
    expect(screen.queryByRole('region', { name: COLUMN.done })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(STORED_STATES) ?? 'null')).toMatchObject({
      done: 'rail',
      restore: { done: 'slice' },
    });
    first.unmount();

    openBoard();
    await findTitle('To do');
    expect(
      screen.getByRole('button', { name: 'Show the Done column, 1 task' }),
    ).toBeInTheDocument();
    await first.user.click(screen.getByRole('button', { name: 'Show the Done column, 1 task' }));
    expect(trackOf(columnNamed(COLUMN.done))).toHaveAttribute('data-width', 'slice');
    expect(rail).not.toBeInTheDocument();
  });

  it('[web-108] the Running menu sets the pair and its rail names Waiting while something waits', async () => {
    await world.seed({ id: 'r1', title: 'Running now', status: 'running' });
    await world.seed({ id: 'w1', title: 'Waiting on CI', status: 'waiting' });
    await world.seed({ id: 'w2', title: 'Waiting on review', status: 'waiting' });
    const { user } = openBoard();
    await findTitle('Running now');

    await user.click(screen.getByRole('button', { name: 'Running and Waiting width' }));
    expect(
      await screen.findByText('Waiting follows Running. Remembered on this device.'),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole('menuitemradio', { name: 'Hidden' }));

    await screen.findByRole('button', { name: 'Show Running (1) and Waiting (2)' });
    expect(screen.queryByRole('region', { name: COLUMN.waiting })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: COLUMN.running })).not.toBeInTheDocument();
  });

  it('[web-108] the Needs me rail says how many tasks need you and keeps its tint only while it holds tasks', async () => {
    await world.seed({ id: 'n1', title: 'Needs a look', status: 'needs-me' });
    await world.seed({ id: 'n2', title: 'Needs another', status: 'needs-me' });
    localStorage.setItem(STORED_STATES, JSON.stringify({ needsMe: 'rail', running: 'rail' }));
    openBoard();

    const rail = await screen.findByRole('button', {
      name: 'Show the Needs me column, 2 tasks need you',
    });
    expect(rail).toHaveAttribute('data-tinted', 'true');
    expect(
      screen.getByRole('button', { name: 'Show the Running column, 0 tasks' }),
    ).not.toHaveAttribute('data-tinted');
  });

  it('[web-108] a tablet and a phone ignore the stored states', async () => {
    await world.seed({ id: 't1', title: 'To do', status: 'todo' });
    localStorage.setItem(STORED_STATES, JSON.stringify({ todo: 'rail', done: 'slice' }));
    media.width = 800;
    const tablet = openBoard();

    await findTitle('To do');
    expect(screen.queryByRole('button', { name: /width$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Show the/ })).not.toBeInTheDocument();
    expect(document.querySelector('[data-width]')).toBeNull();
    tablet.unmount();

    media.phone = true;
    openBoard();
    await findTitle('To do');
    expect(screen.queryByRole('button', { name: /^Show the/ })).not.toBeInTheDocument();
    expect(document.querySelector('[data-width]')).toBeNull();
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

  it('[web-108] a slice stays open while its width menu is open', async () => {
    await world.seed({ id: 'd1', title: 'Finished', status: 'done' });
    const { user } = openBoard();
    await findTitle('Finished');
    const track = trackOf(columnNamed(COLUMN.done));

    await user.click(screen.getByRole('button', { name: 'Done column width' }));
    expect(track).toHaveAttribute('data-open', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(track).not.toHaveAttribute('data-open'));
  });
});

describe('opening a card', () => {
  const body = (title: string): HTMLElement => {
    const meta = cardNamed(title).querySelector<HTMLElement>('.rumo-card-meta');
    if (meta === null) throw new Error(`no body for ${title}`);
    return meta;
  };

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
    expect(world.moves[0]).toMatchObject({ id: 't1', status: 'done', afterId: 'd1' });
    await waitFor(() => expect(cardsIn(columnNamed(COLUMN.done))).toEqual(['Done one', 'Mover']));
  });

  it('[web-029] a card dropped on an empty box lands in that column and the box shows what the drop does', async () => {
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

  it('[web-029] Todo, Needs me and Done rails take drops and the Running rail refuses them', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    localStorage.setItem(
      STORED_STATES,
      JSON.stringify({ needsMe: 'rail', done: 'rail', running: 'rail' }),
    );
    openBoard();
    await findTitle('Mover');

    await dragCard(
      cardNamed('Mover'),
      screen.getByRole('button', { name: /^Show the Running column/ }),
    );
    expect(world.moves).toHaveLength(0);

    await dragCard(
      cardNamed('Mover'),
      screen.getByRole('button', { name: /^Show the Needs me column/ }),
    );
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
