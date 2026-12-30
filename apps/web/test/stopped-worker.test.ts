import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { REFERENCE_GAP_MS } from '../src/tasks/live-reload.js';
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

const WITHIN_MS = 15_000;

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('a stopped worker in the shell', () => {
  it('[web-698] is named in a notice that leaves when the state ends', async () => {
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

  it('[web-737] shows a stop and a return within 15 s while a running task changes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.features = ['stopped-workers'];
    world.machines.push({ name: 'mini', clientStatus: 'current', lastSeenAt: isoAt(0) });
    world.stoppedWorkers = [];
    const elsewhere = await world.seed({
      id: 't2',
      title: 'Elsewhere',
      status: 'running',
      overrides: { machine: 'mini', lastActiveAt: isoAt(-minutes(9)) },
    });
    let beats = 0;
    const heartbeat = async () => {
      beats += 1;
      elsewhere.lastActiveAt = isoAt(-minutes(9) + beats * 1_000);
      await act(async () => world.push('changed'));
    };
    openBoard();
    await waitFor(() => expect(card()).toHaveTextContent('Active 10 min ago'));
    await waitFor(() => expect(world.eventStreamsOpened).toBe(1));
    await advance(REFERENCE_GAP_MS + 1_000);

    await heartbeat();
    await advance(200);
    world.stoppedWorkers = [{ name: 'mac', reason: 'keychain', since: isoAt(-minutes(5)) }];
    await heartbeat();
    await advance(WITHIN_MS);

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(card()).toHaveTextContent('mac is stopped');

    world.stoppedWorkers = [];
    await heartbeat();
    await advance(WITHIN_MS);

    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(card()).toHaveTextContent('Active 10 min ago');
  });

  it('[web-698] is never asked about where the server does not report stops', async () => {
    openBoard();

    await waitFor(() => expect(card()).toHaveTextContent('Active 10 min ago'));
    await waitFor(() => expect(world.machineQueries).not.toEqual([]));
    expect(world.machineQueries.join()).not.toContain('withStoppedWorkers');
    expect(screen.queryByText(/is stopped/)).toBeNull();
  });
});
