import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BoardWorld, frozenClock, isoAt, minutes } from './board-world.js';
import { renderApp } from './render.js';

const WHY = 'mac is stopped: it waits for Keychain access on that Mac.';
const NOTICE = `${WHY} Choose Always Allow in the dialog there. If no dialog is open, choose Restart worker in the Rumo Server menu-bar menu.`;

let world: BoardWorld;

beforeEach(async () => {
  world = new BoardWorld({ session: 'not-required' });
  world.machines = [{ name: 'mac', clientStatus: 'current', lastSeenAt: isoAt(0) }];
  world.stoppedWorkers = [{ name: 'mac', reason: 'keychain', since: isoAt(-minutes(5)) }];
  await world.seed({
    id: 't1',
    title: 'Busy',
    status: 'running',
    overrides: { machine: 'mac', lastActiveAt: isoAt(-minutes(10)) },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const openBoard = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: '/', check: world.check, clock: frozenClock });
};

const card = () => screen.getByRole('link', { name: 'Busy' }).closest('article');

describe('a stopped worker in the shell', () => {
  it('[web-694] is named in a notice that leaves when the state ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.features = ['stopped-workers'];
    openBoard();

    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(card()).toHaveTextContent('mac is stopped');
    expect(card()).not.toHaveTextContent('Active');
    expect(card()?.querySelector('[data-pulse]')).toBeNull();

    world.stoppedWorkers = [];
    await act(() => vi.advanceTimersByTimeAsync(minutes(1)));

    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    expect(card()).toHaveTextContent('Active 10 min ago');
  });

  it('[web-694] is never asked about where the server does not report stops', async () => {
    openBoard();

    await waitFor(() => expect(card()).toHaveTextContent('Active 10 min ago'));
    await waitFor(() => expect(world.machineQueries).not.toEqual([]));
    expect(world.machineQueries.join()).not.toContain('withStoppedWorkers');
    expect(screen.queryByText(/is stopped/)).toBeNull();
  });
});
