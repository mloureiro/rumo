import type { UiTaskListItem } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import type { BoardMachine } from '../src/routes/board/board-data.js';
import { isPinned, offlineMachine } from '../src/components/machines/index.js';
import { BoardWorld, FROZEN_NOW, minutes } from './board-world.js';

const world = new BoardWorld();

const taskOf = (overrides: Partial<UiTaskListItem>): Promise<UiTaskListItem> =>
  world.seed({ id: `t${world.tasks.length}`, title: 'x', overrides });

const machine = (name: string, lastSeenAt: number | null): BoardMachine => ({
  name,
  lastSeenAt,
  stopped: undefined,
  incompatible: false,
  heldUntil: new Map(),
  openTasks: new Set(),
});

const WINDOW_SECONDS = 270;

describe('pinned to a machine', () => {
  it('[web-033] needs a machine and a directory, a legacy directory, or a session to resume', async () => {
    const cases = {
      unpinned: await taskOf({ machine: null, directoryId: null }),
      machineOnly: await taskOf({ machine: 'laptop', directoryId: null, legacyDirectory: null }),
      directory: await taskOf({
        machine: 'laptop',
        directoryId: '4f8d9a50-0000-4000-8000-000000000001',
      }),
      legacy: await taskOf({ machine: 'laptop', legacyDirectory: 'sealed' }),
      resume: await taskOf({ machine: 'laptop', next: 'resume', sessionId: 'abc' }),
      resumeWithoutSession: await taskOf({ machine: 'laptop', next: 'resume', sessionId: null }),
      directoryWithoutMachine: await taskOf({
        machine: null,
        directoryId: '4f8d9a50-0000-4000-8000-000000000001',
      }),
    };
    expect(Object.fromEntries(Object.entries(cases).map(([k, t]) => [k, isPinned(t)]))).toEqual({
      unpinned: false,
      machineOnly: false,
      directory: true,
      legacy: true,
      resume: true,
      resumeWithoutSession: false,
      directoryWithoutMachine: false,
    });
  });
});

describe('pinned machine offline', () => {
  const pinned = (status: UiTaskListItem['status']): Promise<UiTaskListItem> =>
    taskOf({
      status,
      machine: 'laptop',
      directoryId: '4f8d9a50-0000-4000-8000-000000000001',
    });
  const offline = async (
    seenMinutesAgo: number | null,
    window: number | null = WINDOW_SECONDS,
    task?: UiTaskListItem,
  ) =>
    offlineMachine(
      task ?? (await pinned('todo')),
      [machine('laptop', seenMinutesAgo === null ? null : FROZEN_NOW - minutes(seenMinutesAgo))],
      window,
      FROZEN_NOW,
    );

  it('[web-033] is offline when the last sighting is older than the window or missing', async () => {
    expect(await offline(4)).toBeNull();
    expect(await offline(5)).toMatchObject({ lastSeenAt: FROZEN_NOW - minutes(5) });
    expect(await offline(null)).toMatchObject({ lastSeenAt: null });
  });

  it('[web-033] shows no mark without the feature or for a machine the list does not hold', async () => {
    expect(await offline(60, null)).toBeNull();
    expect(
      offlineMachine(await pinned('todo'), [machine('other', null)], WINDOW_SECONDS, FROZEN_NOW),
    ).toBeNull();
  });

  it('[web-033] marks only an open pinned task in Todo or Backlog', async () => {
    expect(await offline(60, WINDOW_SECONDS, await pinned('backlog'))).not.toBeNull();
    const closed = { ...(await pinned('backlog')), closed: true };
    expect(await offline(60, WINDOW_SECONDS, closed)).toBeNull();
    expect(await offline(60, WINDOW_SECONDS, await pinned('running'))).toBeNull();
    expect(await offline(60, WINDOW_SECONDS, await pinned('done'))).toBeNull();
    expect(
      await offline(60, WINDOW_SECONDS, await taskOf({ status: 'todo', machine: 'laptop' })),
    ).toBeNull();
  });
});
