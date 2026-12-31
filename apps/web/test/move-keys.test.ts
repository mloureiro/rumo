import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { media } from './setup.js';
import { BoardWorld, frozenClock } from './board-world.js';
import { cardNamed, cardsIn, columnNamed } from './board-drag.js';
import { renderApp } from './render.js';

const TODO = /^todo/i;
const BACKLOG = /^backlog/i;
const NEEDS_ME = /^needs me/i;

let world: BoardWorld;

beforeEach(() => {
  world = new BoardWorld({ session: 'not-required' });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const openBoard = async (first = 'First') => {
  vi.stubGlobal('fetch', world.fetch);
  const app = renderApp({ check: world.check, clock: frozenClock });
  await screen.findByRole('link', { name: first });
  return app;
};

const seedTodo = async (): Promise<void> => {
  await world.seed({ id: 't1', title: 'First', status: 'todo' });
  await world.seed({ id: 't2', title: 'Second', status: 'todo' });
  await world.seed({ id: 't3', title: 'Third', status: 'todo' });
};

const title = (name: string): HTMLElement => screen.getByRole('link', { name });
const grip = (name: string): HTMLElement => screen.getByRole('button', { name: `Move ${name}` });
const focus = (element: HTMLElement): void => act(() => element.focus());
const place = (): HTMLElement | null => document.querySelector<HTMLElement>('.rumo-drop-place');
const hint = (): string | undefined =>
  document.querySelector('.rumo-key-hint')?.textContent ?? undefined;
const said = (text: string | RegExp): HTMLElement => screen.getByText(text);
const item = (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole('menuitem', { name });

describe('moving a card by the keyboard', () => {
  it('[web-571] Space lifts, an arrow shows the place and Space sends it, keeping the focus', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(title('First'));

    await user.keyboard(' ');
    expect(said('First lifted. Todo: 1 of 3 · stays Normal.')).toBeInTheDocument();
    expect(cardNamed('First')).toHaveAttribute('data-picked', 'true');

    await user.keyboard('{ArrowDown}');
    expect(said('Todo: 2 of 3 · stays Normal.')).toBeInTheDocument();
    expect(place()).toHaveTextContent('2 of 3 · stays Normal');
    expect(hint()).toBe('↑ ↓ move within Normal · Space drops · Esc cancels');
    expect(world.moves).toEqual([]);

    await user.keyboard(' ');

    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['Second', 'First', 'Third']));
    expect(world.moves).toEqual([{ id: 't1', status: 'todo', afterId: 't2', beforeId: 't3' }]);
    await waitFor(() => expect(title('First')).toHaveFocus());
    expect(place()).toBeNull();
    expect(hint()).toBeUndefined();
    expect(screen.queryByText('Todo: 2 of 3 · stays Normal.')).not.toBeInTheDocument();
  });

  it('[web-571] the arrows take the card to the next column that accepts it, and Enter drops it', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(grip('Second'));

    await user.keyboard(' {ArrowRight}');
    expect(said('Needs me · Newest first: it lands on top.')).toBeInTheDocument();
    expect(within(columnNamed(NEEDS_ME)).getByText(/lands on top/)).toBeInTheDocument();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(cardsIn(columnNamed(NEEDS_ME))).toEqual(['Second']));
    expect(world.moves).toEqual([{ id: 't2', status: 'needs-me' }]);
    await waitFor(() => expect(grip('Second')).toHaveFocus());
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it.each([
    { view: 'the board', path: '/' },
    { view: 'List', path: '/list' },
  ])(
    '[web-572] keeps the card or its landing place in view on $view, stepping back too',
    async ({ path }) => {
      await seedTodo();
      vi.stubGlobal('fetch', world.fetch);
      const scrolled: Element[] = [];
      vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
        this: HTMLElement,
      ) {
        scrolled.push(this);
      });
      const { user } = renderApp({ path, check: world.check, clock: frozenClock });
      await screen.findByRole('link', { name: 'Second' });
      focus(title('Second'));
      const card = title('Second').closest('[data-card]');

      await user.keyboard(' ');
      for (const [key, shown] of [
        ['{ArrowDown}', place],
        ['{ArrowUp}', () => card],
        ['{ArrowUp}', place],
        ['{ArrowDown}', () => card],
      ] as const) {
        scrolled.length = 0;
        await user.keyboard(key);
        expect(scrolled.at(-1)).toBe(shown());
      }
    },
  );

  it('[web-571] Escape writes nothing', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(title('Third'));

    await user.keyboard(' {ArrowUp}{Escape}');

    expect(said('Move cancelled. Third is where it was.')).toBeInTheDocument();
    expect(place()).toBeNull();
    expect(title('Third')).toHaveFocus();
    expect(world.moves).toEqual([]);
  });

  it('[web-572] taking the focus away cancels', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(title('First'));
    await user.keyboard(' {ArrowDown}');

    await user.click(title('Second').closest('[data-column]')!.querySelector('.rumo-col-head')!);

    await waitFor(() => expect(place()).toBeNull());
    expect(world.moves).toEqual([]);
  });

  it('[web-572] a list read again while a card is lifted keeps it lifted and focused', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(title('First'));
    await user.keyboard(' {ArrowDown}');

    world.tasks.reverse();
    await act(async () => world.push('changed'));
    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['Third', 'Second', 'First']));

    await waitFor(() => expect(title('First')).toHaveFocus());
    expect(cardNamed('First')).toHaveAttribute('data-picked', 'true');
  });

  it('[web-572] a lifted card that a worker takes is let go with a reason', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(title('First'));
    await user.keyboard(' ');

    world.tasks.find((task) => task.id === 't1')!.status = 'running';
    await act(async () => world.push('changed'));

    expect(
      await screen.findByText("Couldn't move First. It is running: wait until it reports back.", {
        selector: '.rumo-toasts *',
      }),
    ).toBeInTheDocument();
    expect(place()).toBeNull();
  });

  it('[web-572] a card that leaves the view hands the focus to the one after it', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(title('Second'));

    await user.keyboard(' {ArrowRight}{ArrowRight}{ArrowRight} ');

    await waitFor(() => expect(world.closings).toEqual([{ id: 't2', closed: true }]));
    await waitFor(() => expect(title('Third')).toHaveFocus());
  });
});

describe('lifting a blocked card by the keyboard', () => {
  it('[web-772] names its place in Blocked without a refusal, and the arrows up and down say Blocked has no places', async () => {
    world.features = ['dependencies'];
    await world.seed({ id: 'r1', title: 'The blocker', status: 'running' });
    await world.seed({ id: 't1', title: 'First', status: 'todo' });
    await world.seed({ id: 't2', title: 'Second', status: 'todo' });
    world.dependencies.set('t1', ['r1']);
    world.dependencies.set('t2', ['r1']);
    const { user } = await openBoard();
    focus(title('Second'));

    await user.keyboard(' ');
    expect(said('Second lifted. Blocked: 2 of 2.')).toBeInTheDocument();

    await user.keyboard('{ArrowUp}');
    expect(said('Blocked has no places to move to.')).toBeInTheDocument();
    expect(screen.queryByText(/sits here only while/)).not.toBeInTheDocument();
  });
});

describe('the moves that ask for something first', () => {
  it('[web-571] a proposal dropped on Todo by the keyboard asks for its prompt', async () => {
    await world.seed({
      id: 'p1',
      title: 'First',
      status: 'backlog',
      overrides: { proposed: true, createdBy: 'agent' },
    });
    const { user } = await openBoard();
    focus(title('First'));

    await user.keyboard(' {ArrowRight} ');

    const dialog = await screen.findByRole('dialog');
    expect(world.moves).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['First']));
    await waitFor(() => expect(grip('First')).toHaveFocus());
  });

  it('[web-570] a closed card offers Reopen alone', async () => {
    await world.seed({
      id: 'c1',
      title: 'Old',
      status: 'done',
      overrides: { closed: true },
    });
    await world.seed({ id: 't1', title: 'First', status: 'todo' });
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ check: world.check, clock: frozenClock });
    await user.click(await screen.findByRole('button', { name: 'Open Closed' }));
    await user.click(await screen.findByRole('button', { name: 'Move Old' }));

    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((entry) => entry.textContent),
    ).toEqual(['Reopen']);
    await user.click(within(menu).getByRole('menuitem', { name: 'Reopen' }));

    await waitFor(() => expect(world.closings).toEqual([{ id: 'c1', closed: false }]));
    expect(await screen.findByText('Old reopened. It is in Done.')).toBeInTheDocument();
  });
});

describe('Undo pressed by the keyboard', () => {
  const moveDown = async () => {
    await seedTodo();
    const app = await openBoard();
    await app.user.click(grip('First'));
    await app.user.click(await item('Move to bottom'));
    act(() => screen.getByRole('button', { name: 'Undo' }).focus());
    return app;
  };

  it('[web-572] keeps the focus on the card it puts back', async () => {
    const { user } = await moveDown();

    await user.keyboard('{Enter}');

    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['First', 'Second', 'Third']));
    expect(await screen.findByText('First is back in Todo.')).toBeInTheDocument();
    await waitFor(() => expect(grip('First')).toHaveFocus());
  });

  it('[web-572] keeps the focus on the card when the server refuses it', async () => {
    const { user } = await moveDown();
    world.refusedMoves = 'The task changed.';

    await user.keyboard('{Enter}');

    expect(
      await screen.findByText(/undo the move of First\./, { selector: '.rumo-toasts *' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['Second', 'Third', 'First']));
    await waitFor(() => expect(grip('First')).toHaveFocus());
  });
});

describe('Undo of a card whose column is no longer shown', () => {
  it('[web-572] puts the focus on the bar of that column', async () => {
    await seedTodo();
    const { user } = await openBoard();
    await user.click(grip('First'));
    await user.click(await item('Backlog'));
    await user.click(screen.getByRole('button', { name: 'Collapse Todo' }));
    act(() => screen.getByRole('button', { name: 'Undo' }).focus());

    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Todo' })).toHaveFocus());
  });
});

describe('a list read again during a lift', () => {
  it('[web-571] announces the place again when it changes, and only then', async () => {
    await seedTodo();
    const { user } = await openBoard();
    focus(title('First'));
    await user.keyboard(' {ArrowDown}');
    const region = said('Todo: 2 of 3 · stays Normal.');
    const heard: string[] = [];
    const observer = new MutationObserver(() => heard.push(region.textContent ?? ''));
    observer.observe(region, { childList: true, characterData: true, subtree: true });

    await world.seed({ id: 't4', title: 'Fourth', status: 'todo' });
    await act(async () => world.push('changed'));
    await waitFor(() => expect(region).toHaveTextContent('Todo: 2 of 4 · stays Normal.'));
    await act(async () => world.push('changed'));
    observer.disconnect();

    expect(heard).toEqual(['Todo: 2 of 4 · stays Normal.']);
  });
});

describe('moving a card by its grip', () => {
  it('[web-570] names the place, says why a move is not offered and lists the columns that accept', async () => {
    await seedTodo();
    const { user } = await openBoard();

    await user.click(grip('First'));

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Todo · 1 of 3')).toBeInTheDocument();
    for (const name of ['Move to top', 'Move up']) {
      expect(await item(new RegExp(`^${name}`))).toBeDisabled();
      expect(await item(new RegExp(`^${name}`))).toHaveTextContent('Already at the top of Todo');
    }
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((entry) => entry.textContent)
        .slice(4),
    ).toEqual(['Backlog', 'Needs me', 'Done', 'Closed']);
  });

  it('[web-570] moves to the bottom and keeps the focus on the grip', async () => {
    await seedTodo();
    const { user } = await openBoard();

    await user.click(grip('First'));
    await user.click(await item('Move to bottom'));

    await waitFor(() => expect(cardsIn(columnNamed(TODO))).toEqual(['Second', 'Third', 'First']));
    expect(world.moves).toEqual([{ id: 't1', status: 'todo', afterId: 't3' }]);
    await waitFor(() => expect(grip('First')).toHaveFocus());
  });

  it('[web-570] offers only other columns for a card that needs me', async () => {
    await world.seed({ id: 't1', title: 'First', status: 'needs-me' });
    const { user } = await openBoard();

    await user.click(grip('First'));

    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((entry) => entry.textContent),
    ).toEqual(['Backlog', 'Todo', 'Done', 'Closed']);
  });

  it('[web-570] gives no grip to a running card, and Space on it does not scroll', async () => {
    await world.seed({ id: 'r1', title: 'First', status: 'running' });
    await openBoard();

    expect(screen.queryByRole('button', { name: 'Move First' })).not.toBeInTheDocument();
    const pressed = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    act(() => void title('First').dispatchEvent(pressed));
    expect(pressed.defaultPrevented).toBe(true);
  });

  it('[web-570] opens on a phone', async () => {
    media.phone = true;
    await seedTodo();
    const { user } = await openBoard();

    await user.click(grip('Second'));
    await user.click(await item('Backlog'));

    await waitFor(() => expect(cardsIn(columnNamed(BACKLOG))).toEqual(['Second']));
  });

  it('[web-570] puts the focus back on the grip when the card moves under an open menu', async () => {
    await seedTodo();
    const { user } = await openBoard();
    await user.click(grip('First'));
    await screen.findByRole('menu');

    world.tasks.find((task) => task.id === 't1')!.status = 'backlog';
    await act(async () => world.push('changed'));

    await waitFor(() => expect(cardsIn(columnNamed(BACKLOG))).toEqual(['First']));
    await waitFor(() => expect(grip('First')).toHaveFocus());
  });

  it('[web-570] leaves the focus in an open menu when the board is read again', async () => {
    await seedTodo();
    const { user } = await openBoard();
    await user.click(grip('First'));
    const entry = await item('Move to bottom');
    focus(entry);

    world.tasks.find((task) => task.id === 't2')!.status = 'backlog';
    await act(async () => world.push('changed'));
    await waitFor(() => expect(cardsIn(columnNamed(BACKLOG))).toEqual(['Second']));

    expect(entry).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  });
});
