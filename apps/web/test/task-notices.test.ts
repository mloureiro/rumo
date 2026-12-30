import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';

const ID = 't1';

const open = async (world: PagesWorld) => {
  vi.stubGlobal('fetch', world.fetch);
  renderApp({ path: `/tasks/${ID}`, check: world.check, clock: frozenClock });
  return screen.findByRole('region', { name: 'Thread' });
};

const seed = async (overrides: Record<string, unknown>, status: 'running' | 'todo' | 'done') => {
  const world = new PagesWorld({ session: 'not-required' });
  world.features = ['schedules'];
  await world.seed({ id: ID, title: 'Noted', status, overrides });
  return world;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('notices in the conversation', () => {
  it.each([
    ['a closed task', 'done', { closed: true }, 'This task is closed. Workers ignore it.'],
    ['a borrowed slot', 'running', { borrowed: true }, "Borrowed: Running in another lane's slot."],
    [
      'a queued resume',
      'todo',
      { next: 'resume', machine: 'laptop' },
      'At the top of Todo: it resumes its session when a machine is free.',
    ],
  ] as const)('[web-517] says so for %s', async (_name, status, overrides, sentence) => {
    const thread = await open(await seed(overrides, status));

    const found = await within(thread).findByText(sentence);
    expect(found.closest('[role="note"]')).not.toBeNull();
  });

  it('[web-517] names the schedule a task is an occurrence of and how often it runs', async () => {
    const world = await seed({ scheduleId: 's1' }, 'todo');
    await world.seedSchedule({ id: 's1', title: 'Nightly build' });

    const thread = await open(world);

    expect(await within(thread).findByRole('link', { name: 'Nightly build' })).toHaveAttribute(
      'href',
      '/automation',
    );
    expect(within(thread).getByText(/^every /i)).toBeInTheDocument();
  });

  it('[web-517] still says a task repeats where the schedule cannot be listed', async () => {
    const world = await seed({ scheduleId: 's1' }, 'todo');
    world.features = [];

    const thread = await open(world);

    expect(await within(thread).findByText(/Occurrence\s+of a repeating task/)).toBeInTheDocument();
  });

  it('[web-517] names the lane a running task is in beside the Lane setting', async () => {
    const world = await seed({ lane: 'quick' }, 'running');

    await open(world);

    expect(screen.getByText(/· running in quick$/)).toBeInTheDocument();
  });
});
