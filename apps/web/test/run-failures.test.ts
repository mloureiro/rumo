import type { UiThreadNote } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { runFailuresOf } from '../src/routes/task/run-failures.js';
import type { ThreadEntry } from '../src/routes/task/task-model.js';

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 23, 7, minute)).toISOString();

const entry = (minute: number, author: UiThreadNote['author'], body: string): ThreadEntry => ({
  note: {
    id: `${minute}`,
    author,
    kind: 'event',
    by: 'laptop',
    createdAt: at(minute),
  } as UiThreadNote,
  body,
  questions: null,
  answers: null,
  suggestion: null,
});

const run = (id: string, from: number, to: number) => ({
  id,
  startedAt: at(from),
  lastEventAt: at(to),
});

const FAILED = 'No directory in the project on this machine. Add one.';
const REASON = 'No directory in the project on this machine.';

const failures = (...input: Parameters<typeof runFailuresOf>) =>
  Object.fromEntries(runFailuresOf(...input));

describe('runFailuresOf()', () => {
  it('[web-636] gives each run the failure that ended it', () => {
    const thread = [
      entry(5, 'system', FAILED),
      entry(6, 'server', 'Queued for a fresh run.'),
      entry(15, 'server', 'Taken back from laptop: no sign of life for 20 minutes.'),
    ];
    expect(failures(thread, [run('a', 1, 4), run('b', 7, 9), run('c', 20, 21)])).toEqual({
      a: REASON,
      b: 'Taken back from laptop: no sign of life for 20 minutes.',
    });
  });

  it('[web-636] takes no stop, pause, watch or unreadable note as a failure', () => {
    const thread = [
      entry(2, 'system', 'Stopped by you.'),
      entry(3, 'system', 'Paused on laptop: its quick lane needed the slot.'),
      entry(4, 'system', 'rumo: watch ci ended'),
      { ...entry(5, 'system', ''), body: null },
    ];
    expect(failures(thread, [run('a', 1, 6)])).toEqual({});
  });

  it.each(['Queued for a fresh run.', 'Moved from todo to running.'])(
    '[web-636] leaves a run alone when the failure came after "%s" and before any transcript',
    (queued) => {
      const thread = [entry(10, 'server', queued), entry(11, 'system', FAILED)];
      expect(failures(thread, [run('a', 1, 4)])).toEqual({});
    },
  );
});
