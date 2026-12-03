import { screen, waitFor, within } from '@testing-library/react';
import { open } from '@rumo/sealing';
import { bindings } from '@rumo/sealing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LEAN_LIST_FEATURE } from '../src/routes/board/board-data.js';
import { BoardWorld, OWNER_KEYS, frozenClock } from './board-world.js';
import { cardNamed, cardsIn, columnNamed, dragCard, installBoardLayout } from './board-drag.js';
import { renderApp } from './render.js';
import { TaskWorld } from './task-world.js';

// The Backlog page is a one-column board until its redesign, so no real page has both columns the
// proposal drop needs; this gives the board the two so that path stays proven.
vi.mock('../src/routes/backlog/BacklogPage.js', async () => {
  const { createElement } = await import('react');
  const { BoardView } = await import('../src/routes/board/index.js');
  return {
    BacklogPage: () => createElement(BoardView, { heading: 'Backlog', only: ['backlog', 'todo'] }),
  };
});

const COLUMN = {
  backlog: /^backlog/i,
  todo: /^todo/i,
};

let world: BoardWorld;
let restoreLayout: () => void;

const openBacklog = (check = world.check) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: '/backlog', check, clock: frozenClock });
};

beforeEach(() => {
  world = new BoardWorld({ session: 'not-required' });
  restoreLayout = installBoardLayout();
});

afterEach(() => {
  restoreLayout();
  vi.unstubAllGlobals();
});

describe('proposals', () => {
  const proposal = async (): Promise<void> => {
    await world.seed({
      id: 'p1',
      title: 'Proposed work',
      status: 'backlog',
      prompt: 'Do the proposed thing',
      overrides: { createdBy: 'agent', proposed: true },
    });
  };

  it('[web-030] dragging a proposal to Todo shows its editable prompt before it moves', async () => {
    await proposal();
    openBacklog();
    await findTitle('Proposed work');

    await dragCard(cardNamed('Proposed work'), columnNamed(COLUMN.todo));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      'Do the proposed thing',
    );
    expect(world.moves).toHaveLength(0);
  });

  it('[web-030] on a server that lists tasks without prompts, the board asks for lean lists and fetches the proposal prompt on drop', async () => {
    world = new TaskWorld({ session: 'not-required' });
    world.features = [LEAN_LIST_FEATURE];
    await proposal();
    openBacklog();
    await findTitle('Proposed work');
    expect(world.listQueries.length).toBeGreaterThan(0);
    expect(world.listQueries.every((query) => query.includes('withoutInput=true'))).toBe(true);

    await dragCard(cardNamed('Proposed work'), columnNamed(COLUMN.todo));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      'Do the proposed thing',
    );
    expect(world.moves).toHaveLength(0);
  });

  it('[web-030] the prompt opens only once the drag has stopped clearing text selections', async () => {
    await proposal();
    openBacklog();
    await findTitle('Proposed work');
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const selectionListeners = (spy: typeof added) =>
      spy.mock.calls.filter(([type]) => type === 'selectionchange').map(([, listener]) => listener);
    let stillClearing: unknown[] | null = null;
    const watch = new MutationObserver(() => {
      if (stillClearing !== null || document.querySelector('[role="dialog"]') === null) return;
      const gone = selectionListeners(removed);
      stillClearing = selectionListeners(added).filter((listener) => !gone.includes(listener));
    });
    watch.observe(document.body, { childList: true, subtree: true });

    await dragCard(cardNamed('Proposed work'), columnNamed(COLUMN.todo));
    await screen.findByRole('dialog');
    watch.disconnect();

    expect(selectionListeners(added)).not.toEqual([]);
    expect(stillClearing).toEqual([]);
  });

  it('[web-030] confirming starts the proposal with the prompt sealed as the user', async () => {
    await proposal();
    const { user } = openBacklog();
    await findTitle('Proposed work');
    await dragCard(cardNamed('Proposed work'), columnNamed(COLUMN.todo));

    const dialog = await screen.findByRole('dialog');
    const prompt = within(dialog).getByRole('textbox', { name: 'Prompt' });
    await user.clear(prompt);
    await user.type(prompt, 'Do it my way');
    await user.click(within(dialog).getByRole('button', { name: 'Move to Todo' }));

    await waitFor(() => expect(world.moves).toHaveLength(1));
    const move = world.moves[0] as { id: string; status: string; startInput: string };
    expect(move).toMatchObject({ id: 'p1', status: 'todo' });
    expect(move.startInput).not.toContain('Do it my way');
    const opened = await open(
      await OWNER_KEYS,
      bindings.input({ origin: { task: 'p1' }, creator: 'user' }),
      move.startInput,
    );
    expect(opened).toBe('Do it my way');
  });

  it('[web-030] closing the prompt leaves the proposal in Backlog', async () => {
    await proposal();
    const { user } = openBacklog();
    await findTitle('Proposed work');
    await dragCard(cardNamed('Proposed work'), columnNamed(COLUMN.todo));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() =>
      expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveFocus(),
    );

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(world.moves).toHaveLength(0);
    expect(cardsIn(columnNamed(COLUMN.backlog))).toEqual(['Proposed work']);
  });

  it('[web-030] reordering a proposal inside Backlog does not ask for the prompt', async () => {
    await proposal();
    await world.seed({ id: 'b2', title: 'Plain backlog', status: 'backlog' });
    openBacklog();
    await findTitle('Plain backlog');

    await dragCard(cardNamed('Proposed work'), cardNamed('Plain backlog'));

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

const findTitle = async (title: string): Promise<string> => {
  await screen.findByRole('link', { name: title });
  return title;
};
