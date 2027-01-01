import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { media } from './setup.js';
import { BoardWorld, CI_WATCH, frozenClock, hours, isoAt } from './board-world.js';
import {
  cardNamed,
  cardsIn,
  centreOf,
  columnNamed,
  dragCard,
  installBoardLayout,
  settleAfterDrag,
} from './board-drag.js';
import { inPlace, toastOf } from './page-helpers.js';
import { renderApp } from './render.js';

const TODO = /^todo/i;
const BACKLOG = /^backlog/i;
const PROPOSALS = /^proposals/i;
const DONE = /^done/i;

let world: BoardWorld;
let restoreLayout: () => void;

const openBoard = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ check: world.check, clock: frozenClock });
};

beforeEach(() => {
  media.phone = false;
  world = new BoardWorld({ session: 'not-required' });
  restoreLayout = installBoardLayout();
});

afterEach(() => {
  restoreLayout();
  cleanup();
  vi.unstubAllGlobals();
});

const moveToast = (): Promise<HTMLElement> =>
  waitFor(() => {
    const toast = document.querySelector<HTMLElement>('.rumo-toasts [data-tone="ok"]');
    if (toast === null) throw new Error('no toast');
    return toast;
  });

const seedRaise = async (): Promise<void> => {
  await world.seed({
    id: 'h1',
    title: 'First',
    status: 'todo',
    overrides: { priority: 'high' },
  });
  await world.seed({
    id: 'h2',
    title: 'Second',
    status: 'todo',
    overrides: { priority: 'high' },
  });
  await world.seed({ id: 'n3', title: 'Third', status: 'todo' });
};

const raiseThird = async (): Promise<void> => {
  await dragCard(cardNamed('Third'), cardNamed('Second'), { at: 'top' });
};

describe('moving a card on the board', () => {
  it('[web-502] lifting a card does not scroll the board', async () => {
    await seedRaise();
    openBoard();
    await screen.findByRole('link', { name: 'Third' });
    const board = document.querySelector('main')!;
    board.style.overflowY = 'auto';
    const scrollBy = vi.fn();
    board.scrollBy = scrollBy;

    await dragCard(cardNamed('Third'), cardNamed('Second'), { at: 'top', atOnce: true });

    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('[web-504] says the place and the new priority, and Undo gives back the priority and then the place', async () => {
    await seedRaise();
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Third' });

    await raiseThird();

    const toast = await moveToast();
    expect(toast).toHaveTextContent('Third is 2 of 3 in Todo, now High.');
    expect(world.moves).toEqual([{ id: 'n3', status: 'todo', afterId: 'h1', beforeId: 'h2' }]);
    expect(cardsIn(columnNamed(TODO))).toEqual(['First', 'Third', 'Second']);
    await settleAfterDrag();

    await user.click(within(toast).getByRole('button', { name: 'Undo' }));

    await waitFor(async () =>
      expect(await moveToast()).toHaveTextContent('Third is back in Todo.'),
    );
    expect(world.configures).toEqual([{ id: 'n3', priority: 'normal' }]);
    expect(world.moves[1]).toEqual({ id: 'n3', status: 'todo', afterId: 'h2' });
    expect(cardsIn(columnNamed(TODO))).toEqual(['First', 'Second', 'Third']);
  });

  it('[web-504] takes Undo away once the card is seen somewhere else', async () => {
    await seedRaise();
    openBoard();
    await screen.findByRole('link', { name: 'Third' });
    await raiseThird();
    await moveToast();

    world.tasks.find((task) => task.id === 'n3')!.status = 'running';
    await act(async () => world.push('changed'));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument(),
    );
  });

  it('[web-504] closes a card dropped on the Closed bar and Undo opens it again', async () => {
    await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Mover' });

    await dragCard(cardNamed('Mover'), screen.getByRole('button', { name: 'Open Closed' }));

    const toast = await moveToast();
    expect(toast).toHaveTextContent('Mover closed.');
    expect(world.closings).toEqual([{ id: 't1', closed: true }]);
    expect(world.moves).toHaveLength(0);
    await settleAfterDrag();

    await user.click(within(toast).getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['Mover']));
    expect(world.closings[1]).toEqual({ id: 't1', closed: false });
  });

  it('[web-504] offers no Undo for a move that drops the time a task was to start at', async () => {
    await world.seed({
      id: 't1',
      title: 'Later',
      status: 'todo',
      overrides: { notBefore: isoAt(hours(5)) },
    });
    openBoard();
    await screen.findByRole('link', { name: 'Later' });

    await dragCard(cardNamed('Later'), columnNamed(BACKLOG));

    expect(await moveToast()).toHaveTextContent('Later moved to Backlog.');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it.each([
    { asked: 'an open question', openQuestion: true, undo: 0 },
    { asked: 'no open question', openQuestion: false, undo: 1 },
  ])(
    '[web-504] offers $undo Undo for a card with $asked moved out of Needs me',
    async ({ openQuestion, undo }) => {
      await world.seed({
        id: 't1',
        title: 'Asked',
        status: 'needs-me',
        overrides: { openQuestion },
      });
      openBoard();
      await screen.findByRole('link', { name: 'Asked' });

      await dragCard(cardNamed('Asked'), columnNamed(DONE));

      expect(await moveToast()).toHaveTextContent('Asked moved to Done.');
      expect(screen.queryAllByRole('button', { name: 'Undo' })).toHaveLength(undo);
    },
  );

  it.each(['Done', 'Closed'])(
    '[web-504] offers no Undo for a move to %s that ends the watches of a task',
    async (box) => {
      await world.seed({ id: 't1', title: 'Watcher', status: 'needs-me', watches: [CI_WATCH] });
      const { user } = openBoard();
      await screen.findByRole('link', { name: 'Watcher' });

      await user.click(screen.getByRole('button', { name: 'Move Watcher' }));
      await user.click(await screen.findByRole('menuitem', { name: box }));

      await moveToast();
      expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    },
  );

  it.each([
    { card: 'a repeating Todo task', status: 'todo', extra: { scheduleId: 's1' }, box: 'Backlog' },
    { card: 'a repeating Todo task', status: 'todo', extra: { scheduleId: 's1' }, box: 'Closed' },
    { card: 'a woken Todo task', status: 'todo', extra: { woken: true }, box: 'Backlog' },
    { card: 'a paused Todo task', status: 'todo', extra: { paused: true }, box: 'Backlog' },
  ] as const)(
    '[web-504] offers no Undo for $card moved to $box',
    async ({ status, extra, box }) => {
      await world.seed({ id: 't1', title: 'Kept', status, overrides: extra });
      const { user } = openBoard();
      await screen.findByRole('link', { name: 'Kept' });

      await user.click(screen.getByRole('button', { name: 'Move Kept' }));
      await user.click(await screen.findByRole('menuitem', { name: box }));

      await moveToast();
      expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    },
  );

  it('[web-504] offers no Undo for a move to Backlog that ends the watches of a task', async () => {
    await world.seed({ id: 't1', title: 'Watcher', status: 'needs-me', watches: [CI_WATCH] });
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Watcher' });

    await user.click(screen.getByRole('button', { name: 'Move Watcher' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Backlog' }));

    await moveToast();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('[web-504] keeps Undo for closing a card with an open question', async () => {
    await world.seed({
      id: 't1',
      title: 'Asked',
      status: 'needs-me',
      overrides: { openQuestion: true },
    });
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Asked' });

    await user.click(screen.getByRole('button', { name: 'Move Asked' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Closed' }));

    expect(within(await moveToast()).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('[web-505] puts a refused card back, says why on it and in the toast, and offers no Undo', async () => {
    await seedRaise();
    world.refusedMoves = 'The task changed.';
    openBoard();
    await screen.findByRole('link', { name: 'Third' });

    await raiseThird();

    const failed = await inPlace(/move Third\./);
    expect(cardNamed('Third')).toContainElement(failed);
    expect(toastOf()).toHaveTextContent('move Third.');
    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['First', 'Second', 'Third']));
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('[web-502] writes nothing and says nothing for a card dropped where it was', async () => {
    await seedRaise();
    openBoard();
    await screen.findByRole('link', { name: 'Third' });

    await dragCard(cardNamed('Second'), cardNamed('Third'), { at: 'top' });
    await settleAfterDrag();

    expect(world.moves).toHaveLength(0);
    expect(document.querySelector('.rumo-toasts [data-tone]')).toBeNull();
  });

  it.each([
    ['under a pointer that has not moved', 0],
    ['with every column shifted one along', 300],
  ])('[web-502] drops what the label says %s', async (_, shift) => {
    await seedRaise();
    openBoard();
    await screen.findByRole('link', { name: 'Third' });
    const card = cardNamed('Third');
    const from = centreOf(card);
    const to = centreOf(columnNamed(DONE));
    const event = (at: { x: number; y: number }) => ({
      pointerId: 7,
      isPrimary: true,
      button: 0,
      pointerType: 'mouse',
      clientX: at.x,
      clientY: at.y,
    });
    await act(async () => void fireEvent.pointerDown(card, event(from)));
    await act(async () => void fireEvent.pointerMove(document, event({ ...from, x: from.x + 12 })));
    await act(async () => void fireEvent.pointerMove(document, event(to)));
    expect(document.querySelector('.rumo-drag-label')).toHaveTextContent(/^Done/);
    const laidOut = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function shifted(this: HTMLElement) {
      const box = laidOut.call(this);
      const { x, y, width, height } = box;
      return {
        ...{ x: x + shift, y, width, height, top: y, bottom: y + height },
        ...{ left: x + shift, right: x + shift + width, toJSON: () => ({}) },
      };
    };

    await act(async () => void fireEvent.pointerUp(document, event(to)));
    HTMLElement.prototype.getBoundingClientRect = laidOut;

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toMatchObject({ id: 'n3', status: 'done' });
  });
});

describe('a proposal dropped on Todo', () => {
  const seedProposal = async (): Promise<void> => {
    await world.seed({
      id: 'p1',
      title: 'Proposed one',
      status: 'backlog',
      prompt: 'Do the thing',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await world.seed({ id: 't1', title: 'Queued', status: 'todo' });
  };

  const drop = async (): Promise<HTMLElement> => {
    await screen.findByRole('link', { name: 'Queued' });
    await dragCard(cardNamed('Proposed one'), cardNamed('Queued'), { at: 'top' });
    return screen.findByRole('dialog');
  };

  it('[web-508] asks for the prompt first and writes nothing when cancelled', async () => {
    await seedProposal();
    const { user } = openBoard();
    const dialog = await drop();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(world.moves).toHaveLength(0);
    expect(cardsIn(columnNamed(PROPOSALS))).toEqual(['Proposed one']);
  });

  it('[web-508] starts it at the place it was dropped, with no Undo', async () => {
    await seedProposal();
    const { user } = openBoard();
    const dialog = await drop();

    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    expect(await moveToast()).toHaveTextContent('Proposed one started. It is in Todo.');
    expect(world.moves).toEqual([
      { id: 'p1', status: 'todo', beforeId: 't1', startInput: expect.any(String) },
    ]);
    expect(cardsIn(columnNamed(TODO))).toEqual(['Proposed one', 'Queued']);
  });

  it('[web-771] says a started proposal with open blockers is in Blocked', async () => {
    await seedProposal();
    world.features = ['dependencies'];
    await world.seed({ id: 'r1', title: 'The blocker', status: 'running' });
    world.dependencies.set('p1', ['r1']);
    const { user } = openBoard();
    const dialog = await drop();

    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    expect(await moveToast()).toHaveTextContent(
      'Proposed one started. It is in Blocked until what it waits for is done.',
    );
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('[web-503] stays a proposal when dropped on Done', async () => {
    await seedProposal();
    openBoard();
    await screen.findByRole('link', { name: 'Queued' });

    await dragCard(cardNamed('Proposed one'), columnNamed(DONE));
    await settleAfterDrag();

    expect(world.moves).toHaveLength(0);
  });
});

describe('moving to and from Blocked', () => {
  const BLOCKED = /^blocked/i;

  const seedBlocked = async (extra: Record<string, unknown> = {}): Promise<void> => {
    world.features = ['dependencies'];
    await world.seed({ id: 'r1', title: 'The blocker', status: 'running' });
    await world.seed({ id: 't1', title: 'Waits', status: 'todo', overrides: extra });
    await world.seed({ id: 't2', title: 'Free', status: 'todo' });
    world.dependencies.set('t1', ['r1']);
  };

  it('[web-770] writes nothing for a card dropped on Blocked or a blocked card dropped on Todo', async () => {
    await seedBlocked();
    openBoard();
    await screen.findByRole('link', { name: 'Waits' });

    await dragCard(cardNamed('Free'), columnNamed(BLOCKED));
    await settleAfterDrag();
    await dragCard(cardNamed('Waits'), columnNamed(TODO));
    await settleAfterDrag();

    expect(world.moves).toHaveLength(0);
    expect(cardsIn(columnNamed(BLOCKED))).toEqual(['Waits']);
    expect(cardsIn(columnNamed(TODO))).toEqual(['Free']);
  });

  it('[web-770] takes a blocked card dropped on Backlog', async () => {
    await seedBlocked();
    openBoard();
    await screen.findByRole('link', { name: 'Waits' });

    await dragCard(cardNamed('Waits'), columnNamed(BACKLOG));

    expect(await moveToast()).toHaveTextContent('Waits moved to Backlog.');
    expect(world.moves).toEqual([expect.objectContaining({ id: 't1', status: 'backlog' })]);
  });

  it('[web-771] says a Backlog card with open blockers dropped on Todo lands in Blocked, and offers Undo', async () => {
    await seedBlocked();
    await world.seed({ id: 'b1', title: 'Parked', status: 'backlog' });
    world.dependencies.set('b1', ['r1']);
    openBoard();
    await screen.findByRole('link', { name: 'Parked' });

    await dragCard(cardNamed('Parked'), columnNamed(TODO));

    const toast = await moveToast();
    expect(toast).toHaveTextContent('Parked moved to Blocked until what it waits for is done.');
    expect(within(toast).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await waitFor(() => expect(cardsIn(columnNamed(BLOCKED))).toContain('Parked'));
  });

  it('[web-772] names the box in the grip menu of a blocked card and offers no place moves and no Todo', async () => {
    await seedBlocked();
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Waits' });

    await user.click(screen.getByRole('button', { name: 'Move Waits' }));

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Blocked · 1 of 1')).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((entry) => entry.textContent),
    ).toEqual(['Backlog', 'Needs me', 'Done', 'Closed']);
  });

  it('[web-772] offers no Undo for a repeating blocked task moved to Done', async () => {
    await seedBlocked({ scheduleId: 's1' });
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Waits' });

    await user.click(screen.getByRole('button', { name: 'Move Waits' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Done' }));

    await moveToast();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('[web-772] Undo of a blocked task moved to Backlog puts it back at its place among the blocked tasks', async () => {
    await seedBlocked();
    await world.seed({ id: 't3', title: 'Also waits', status: 'todo' });
    world.dependencies.set('t3', ['r1']);
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Also waits' });

    await user.click(screen.getByRole('button', { name: 'Move Waits' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Backlog' }));
    const toast = await moveToast();
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(world.moves).toHaveLength(2));
    expect(world.moves[1]).toEqual({ id: 't1', status: 'todo', beforeId: 't3' });
    await waitFor(() => expect(cardsIn(columnNamed(BLOCKED))).toEqual(['Waits', 'Also waits']));
  });

  it('[web-772] offers no Undo for a paused blocked task moved to Backlog', async () => {
    await seedBlocked({ paused: true });
    const { user } = openBoard();
    await screen.findByRole('link', { name: 'Waits' });

    await user.click(screen.getByRole('button', { name: 'Move Waits' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Backlog' }));

    await moveToast();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
});
