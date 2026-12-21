import { doneClientTaskRoute } from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BoardWorld, OWNER_KEYS, frozenClock } from './board-world.js';
import { cardsIn, columnNamed, installBoardLayout } from './board-drag.js';
import { renderApp } from './render.js';

let world: BoardWorld;
let restoreLayout: () => void;
let release: () => void;
let doneRequests: number;

beforeEach(() => {
  world = new BoardWorld({ session: 'not-required' });
  restoreLayout = installBoardLayout();
  release = () => undefined;
  doneRequests = 0;
});

afterEach(() => {
  release();
  restoreLayout();
  vi.unstubAllGlobals();
});

const urlOf = (input: Parameters<typeof fetch>[0]): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

function holdDone(): void {
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = urlOf(input);
    if (url.includes(doneClientTaskRoute.path)) {
      doneRequests += 1;
      await gate;
    }
    return world.fetch(url, init);
  });
}

describe('moving merged cards to Done', () => {
  it('[web-342] stays on screen busy with its starting count while the moves are answered and ignores a second press', async () => {
    const pr = { id: 'pr', pr: await sealMerged(), state: 'merged' as const };
    for (const id of ['n1', 'n2']) {
      await world.seed({
        id,
        title: `Merged ${id}`,
        status: 'needs-me',
        overrides: { prs: [pr] },
      });
    }
    holdDone();
    const { user } = renderApp({ check: world.check, clock: frozenClock });
    await screen.findByRole('link', { name: 'Merged n1' });

    const button = screen.getByRole('button', { name: 'Move merged to Done (2)' });
    await user.click(button);

    await waitFor(() => expect(doneRequests).toBe(1));
    const busy = screen.getByRole('button', { name: 'Move merged to Done (2)' });
    expect(busy).toBe(button);
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    expect(cardsIn(columnNamed(/^needs me/i))).toEqual(['Merged n2']);

    await user.click(busy);
    expect(doneRequests).toBe(1);

    release();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Move merged to Done/ })).not.toBeInTheDocument(),
    );
    expect(doneRequests).toBe(2);
  });
});

async function sealMerged(): Promise<string> {
  return seal(await OWNER_KEYS, bindings.pr('any'), 'https://example.test/pr/1');
}
