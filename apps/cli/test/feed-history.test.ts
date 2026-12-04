import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { SEALED_LIMITS } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { fitFeedsDocument } from '../src/commands/feeds/run.js';
import {
  HISTORY_ERROR_MAX,
  HISTORY_MAX,
  LAST_ERROR_MAX,
  MAX_RUN_TASKS,
  cutText,
  nextFeedState,
  readFeedState,
  type FeedRun,
  type FeedState,
  type FeedTaskRef,
} from '../src/feeds/store.js';
import type { ProfileDirs } from '../src/profile/paths.js';
import { tmpDir } from './support/files.js';

const COUNTS = { listed: 0, created: 0, requeued: 0, rescheduled: 0, closed: 0, failed: 0 };

const runAt = (n: number, extra: Partial<FeedRun> = {}): FeedRun => ({
  startedAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}.000Z`,
  at: `2026-01-01T00:01:${String(n).padStart(2, '0')}.000Z`,
  ok: true,
  error: null,
  counts: { ...COUNTS, listed: n },
  ...extra,
});

const EMPTY: FeedState = { paused: false, last: null, items: {}, history: [] };

function afterRuns(runs: FeedRun[]): FeedState {
  return runs.reduce((state, run) => nextFeedState(state, run, state.items), EMPTY);
}

function stateDirWith(content: unknown): ProfileDirs {
  const state = tmpDir();
  mkdirSync(path.join(state, 'feeds'));
  writeFileSync(path.join(state, 'feeds', 'prs.json'), JSON.stringify(content));
  return { state } as ProfileDirs;
}

describe('feed history', () => {
  it('[cli-087] moves the previous last run to the head of history without its tasks', () => {
    const tasks: FeedTaskRef[] = [{ id: 't1', outcome: 'created' }];
    const state = afterRuns([runAt(1, { tasks }), runAt(2, { tasks }), runAt(3)]);
    expect(state.last?.counts.listed).toBe(3);
    expect(state.history.map((run) => run.counts.listed)).toEqual([2, 1]);
    expect(state.history.every((run) => run.tasks === undefined)).toBe(true);
  });

  it('[cli-087] keeps ten runs in all and drops the oldest on the eleventh', () => {
    const state = afterRuns(Array.from({ length: 11 }, (_, index) => runAt(index + 1)));
    expect(state.history).toHaveLength(HISTORY_MAX);
    expect(state.last?.counts.listed).toBe(11);
    expect(state.history.map((run) => run.counts.listed)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2]);
  });

  it('[cli-087] cuts the error of a run moved into history to 120 characters, and a text to its bound', () => {
    const long = 'x'.repeat(LAST_ERROR_MAX + 1);
    const state = afterRuns([runAt(1, { ok: false, error: long }), runAt(2)]);
    expect(state.history[0]?.error).toHaveLength(HISTORY_ERROR_MAX);
    expect(cutText(long, LAST_ERROR_MAX)).toHaveLength(LAST_ERROR_MAX);
    expect(cutText('short', LAST_ERROR_MAX)).toBe('short');
  });

  it('[cli-087] reads a state file written before history existed, and the next run starts the history', () => {
    const dirs = stateDirWith({ paused: false, last: runAt(1), items: { a: 't1' } });
    const old = readFeedState(dirs, 'prs');
    expect(old.history).toEqual([]);
    expect(nextFeedState(old, runAt(2), old.items).history).toHaveLength(1);
  });

  it('[cli-087] ignores history entries that are not runs when reading', () => {
    const dirs = stateDirWith({ history: [runAt(1), 'junk', { ok: true }, null] });
    expect(readFeedState(dirs, 'prs').history).toEqual([runAt(1)]);
  });
});

describe('fitFeedsDocument', () => {
  const heavyTasks = (): FeedTaskRef[] =>
    Array.from({ length: MAX_RUN_TASKS }, (_, index) => ({
      id: `${String(index).padStart(2, '0')}-${'a'.repeat(33)}`,
      outcome: 'rescheduled' as const,
    }));

  const heavyFeed = (name: string) => ({
    name,
    last: runAt(10, { ok: false, error: 'e'.repeat(LAST_ERROR_MAX), tasks: heavyTasks() }),
    history: Array.from({ length: HISTORY_MAX }, (_, index) =>
      runAt(index, { ok: false, error: 'h'.repeat(HISTORY_ERROR_MAX) }),
    ),
  });

  it('[cli-087] keeps 30 feeds at their maximum under the sealed cap with nothing trimmed', () => {
    const feeds = Array.from({ length: 30 }, (_, index) => heavyFeed(`feed-${index}`));
    const document = fitFeedsDocument(feeds, SEALED_LIMITS['machine.feeds']);
    expect(new TextEncoder().encode(document).length).toBeLessThan(SEALED_LIMITS['machine.feeds']);
    expect(document).toBe(JSON.stringify({ feeds }));
  });

  it('[cli-087] drops the oldest history run of the longest history first, then the task lists, and never a feed', () => {
    const short = { ...heavyFeed('short'), history: heavyFeed('short').history.slice(0, 2) };
    const long = heavyFeed('long');
    const full = JSON.stringify({ feeds: [short, long] }).length;
    const trimmed = JSON.parse(fitFeedsDocument([short, long], full - 1)) as {
      feeds: { history: FeedRun[] }[];
    };
    expect(trimmed.feeds.map((feed) => feed.history.length)).toEqual([2, HISTORY_MAX - 1]);
    expect(trimmed.feeds[1]?.history.at(-1)?.counts.listed).toBe(HISTORY_MAX - 2);

    const bare = JSON.parse(fitFeedsDocument([short, long], 1)) as {
      feeds: { history: unknown[]; last: FeedRun }[];
    };
    expect(bare.feeds).toHaveLength(2);
    expect(bare.feeds.every((feed) => feed.history.length === 0)).toBe(true);
    expect(bare.feeds.every((feed) => feed.last.tasks === undefined)).toBe(true);
  });
});
