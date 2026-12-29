import { deviceStore } from '../src/storage/index.js';
import { clientTranscriptContextRoute, type UiRunContext } from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readContext } from '../src/tasks/context-model.js';
import { OWNER_KEYS, frozenClock } from './board-world.js';
import { json } from './fake-board.js';
import { renderApp } from './render.js';
import { TaskWorld } from './task-world.js';

const ID = 't1';
const RUN = 'run-context-0001';

class ContextWorld extends TaskWorld {
  reading: UiRunContext | null = null;
  contextCalls = 0;

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (method === 'GET' && path === clientTranscriptContextRoute.path) {
      this.contextCalls += 1;
      return json(200, { context: this.reading });
    }
    return super.answer(method, path, body);
  }
}

const reading = async (data: string): Promise<UiRunContext> => ({
  at: '2026-01-01T00:00:00.000Z',
  runId: RUN,
  seq: 3,
  data: await seal(
    await OWNER_KEYS,
    bindings.transcript({ field: 'tr.data', taskId: ID, runId: RUN, seq: 3 }),
    data,
  ),
});

const used = (tokens: number): Promise<UiRunContext> =>
  reading(JSON.stringify({ used: tokens, window: 200_000, windowReported: true, model: 'm' }));

const used50k = (): Promise<UiRunContext> => used(50_000);

const UNKNOWN_WINDOWS = [
  { name: 'a null window', body: { used: 85_208, window: null, model: 'm' } },
  { name: 'a window claude did not report', body: { used: 85_208, window: 200_000, model: 'm' } },
];

let world: ContextWorld;

const open = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

beforeEach(() => {
  world = new ContextWorld({ session: 'not-required' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('context usage on the card', () => {
  it.each(['running', 'needs-me', 'done'] as const)(
    '[web-035] a %s card says the share of the context from 80 %',
    async (status) => {
      world.features = ['context-usage'];
      await world.seed({
        id: ID,
        title: 'Full task',
        status,
        overrides: { context: await used(170_000) },
      });
      open('/');

      expect(await screen.findByText('85 % context')).toBeInTheDocument();
    },
  );

  it('[web-035] a server without the feature keeps working and says nothing', async () => {
    world.features = [];
    await world.seed({
      id: ID,
      title: 'Older server task',
      status: 'running',
      overrides: { context: null },
    });
    open('/');

    expect(await screen.findByRole('link', { name: 'Older server task' })).toBeInTheDocument();
    expect(screen.queryByText(/% context/)).not.toBeInTheDocument();
  });

  it('[web-035] an unreadable reading says nothing and no error', async () => {
    world.features = ['context-usage'];
    await world.seed({
      id: ID,
      title: 'Garbled task',
      status: 'running',
      overrides: { context: await reading('not json') },
    });
    open('/');

    expect(await screen.findByRole('link', { name: 'Garbled task' })).toBeInTheDocument();
    expect(screen.queryByText(/% context/)).not.toBeInTheDocument();
  });

  it.each(UNKNOWN_WINDOWS)(
    '[web-414] a running card with $name says nothing about the context',
    async ({ body }) => {
      world.features = ['context-usage'];
      await world.seed({
        id: ID,
        title: 'Unmeasured task',
        status: 'running',
        overrides: { context: await reading(JSON.stringify(body)) },
      });
      open('/');

      await screen.findByRole('link', { name: 'Unmeasured task' });
      expect(screen.queryByText(/% context/)).not.toBeInTheDocument();
    },
  );
});

describe('context usage on the task page', () => {
  it('[web-060] the bar shows the percentage, the window and the auto-compact marker', async () => {
    world.features = ['transcripts', 'context-usage'];
    world.reading = await used50k();
    await world.seed({ id: ID, title: 'Busy task', status: 'needs-me' });
    open(`/tasks/${ID}`);

    const bar = await screen.findByRole('meter', { name: /context/i });
    expect(bar).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByText('Auto-compact at 80%')).toBeVisible();
    expect(screen.queryByText('Past the auto-compact point')).toBeNull();
    expect(screen.getByText('25% of 200k tokens used')).toBeInTheDocument();
  });

  it('[web-060] says so once the context is past the auto-compact point', async () => {
    world.features = ['transcripts', 'context-usage'];
    world.reading = await used(162_000);
    await world.seed({ id: ID, title: 'Full task', status: 'needs-me' });
    open(`/tasks/${ID}`);

    expect(await screen.findByText('81% of 200k tokens used')).toBeInTheDocument();
    expect(screen.getByText('Past the auto-compact point')).toBeInTheDocument();
  });

  it('[web-520] the collapsed Details bar says how full the context is', async () => {
    world.features = ['transcripts', 'context-usage'];
    world.reading = await reading(
      JSON.stringify({ used: 85_208, window: 1_000_000, windowReported: true, model: 'm' }),
    );
    await world.seed({ id: ID, title: 'Measured', status: 'needs-me' });
    deviceStore().set('task-details', 'bar');
    open(`/tasks/${ID}`);

    const bar = await screen.findByRole('button', { name: 'Show details, 8.5% context used' });
    expect(within(bar).getByText('8.5%')).toBeInTheDocument();
  });

  it('[web-060] the text gives the share of a reported million-token window', async () => {
    world.features = ['transcripts', 'context-usage'];
    world.reading = await reading(
      JSON.stringify({ used: 85_208, window: 1_000_000, windowReported: true, model: 'm' }),
    );
    await world.seed({ id: ID, title: 'Big window task', status: 'needs-me' });
    open(`/tasks/${ID}`);

    expect(await screen.findByText('8.5% of 1M tokens used')).toBeInTheDocument();
  });

  it.each(UNKNOWN_WINDOWS)(
    '[web-414] with $name the page shows the tokens and no meter or percentage',
    async ({ body }) => {
      world.features = ['transcripts', 'context-usage'];
      world.reading = await reading(JSON.stringify(body));
      await world.seed({ id: ID, title: 'Unmeasured task', status: 'needs-me' });
      open(`/tasks/${ID}`);

      const text = await screen.findByText('85.2k tokens used');
      expect(screen.queryByRole('meter')).not.toBeInTheDocument();
      expect(text.closest('section')).not.toHaveTextContent('%');
    },
  );

  it('[web-060] a server without the feature neither shows the bar nor asks for it', async () => {
    world.features = ['transcripts'];
    world.reading = await used50k();
    await world.seed({ id: ID, title: 'Older server task', status: 'needs-me' });
    open(`/tasks/${ID}`);

    await screen.findByRole('heading', { name: 'Older server task' });
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(world.contextCalls).toBe(0);
  });
});

describe('reading a context event', () => {
  it('[web-060] gives no limit for a missing window', async () => {
    const keys = await OWNER_KEYS;
    expect(await readContext(keys, ID, await reading(JSON.stringify({ used: 5 })))).toEqual({
      used: 5,
      limit: null,
    });
  });

  it('[web-060] rejects a missing token count and an undecryptable reading', async () => {
    const keys = await OWNER_KEYS;
    expect(await readContext(keys, ID, await reading(JSON.stringify({ window: 5 })))).toBeNull();
    expect(await readContext(keys, 'other-task', await used50k())).toBeNull();
    expect(await readContext(keys, ID, null)).toBeNull();
  });
});
