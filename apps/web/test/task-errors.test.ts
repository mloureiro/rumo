import type { TaskStatus, UiThreadNote } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { eventKindOf } from '../src/routes/task/server-event-model.js';
import { REFRESH_FAILED, runErrorOf, taskErrors } from '../src/routes/task/task-errors.js';
import type { TaskView, ThreadEntry } from '../src/routes/task/task-model.js';
import { failureOf } from '../src/tasks/failure.js';

const FAILED = 'The agent stopped with an error on buildbox: boom.\n\nThe full log is on buildbox.';
const TAKEN_BACK = 'Taken back from laptop: no sign of life for 20 minutes.';

const note = (author: UiThreadNote['author'], kind: UiThreadNote['kind'] = 'event') => ({
  author,
  kind,
  by: 'buildbox',
});

describe('failureOf()', () => {
  const cases: readonly (readonly [string, Parameters<typeof failureOf>, string | null])[] = [
    [
      'a failure note',
      [note('system'), 'needs-me', FAILED],
      'The agent stopped with an error on buildbox: boom.',
    ],
    [
      'a usage limit note',
      [note('system'), 'needs-me', "Claude's usage limit on buildbox is reached."],
      "Claude's usage limit on buildbox is reached.",
    ],
    [
      'a note with no line break, cut at its first sentence without code marks',
      [note('system'), 'needs-me', '`claude` exited with code 1. Run it again.'],
      'claude exited with code 1.',
    ],
    ['a stop by the owner', [note('system'), 'needs-me', 'Stopped by you.'], null],
    ['a take-back by the server', [note('server'), 'needs-me', TAKEN_BACK], TAKEN_BACK],
    ['another server event', [note('server'), 'needs-me', 'Marked done.'], null],
    ['an agent comment', [note('agent', 'comment'), 'needs-me', 'Done.'], null],
    ['a system comment', [note('system', 'comment'), 'needs-me', 'Started.'], null],
    ['a pause of a queued task', [note('system'), 'todo', 'Paused on buildbox.'], null],
    ['an unreadable note', [note('system'), 'needs-me', null], null],
    ['a watch event', [note('system'), 'needs-me', 'rumo: watch ci ended\n\ndone'], null],
    ['the end of a wait', [note('system'), 'needs-me', 'rumo: wait over: its time ran out.'], null],
  ];
  for (const [name, input, reason] of cases) {
    it(`[web-512] reads ${name}`, () => {
      expect(failureOf(...input)?.sentence ?? null).toBe(reason);
    });
  }

  it('[web-512] keeps the whole text and names the machine of each kind of failure', () => {
    expect(failureOf(note('system'), 'needs-me', FAILED)).toMatchObject({
      full: FAILED,
      machine: 'buildbox',
      at: null,
    });
    expect(failureOf(note('server'), 'needs-me', TAKEN_BACK)?.machine).toBe('laptop');
  });
});

const entry = (author: UiThreadNote['author'], body: string): ThreadEntry => ({
  note: {
    id: body,
    author,
    kind: author === 'user' ? 'comment' : 'event',
    by: 'buildbox',
    createdAt: '2026-12-23T07:00:00.000Z',
  } as UiThreadNote,
  body,
  questions: null,
  answers: null,
  suggestion: null,
});

const view = (thread: readonly ThreadEntry[], closed = false, status: TaskStatus = 'needs-me') =>
  ({ task: { status, closed }, thread }) as unknown as TaskView;

describe('runErrorOf()', () => {
  it('[web-512] looks past what the owner wrote and changed since the run failed', () => {
    const thread = [
      entry('system', FAILED),
      entry('user', 'Try the other folder'),
      entry('server', 'Priority normal → high.'),
    ];
    expect(runErrorOf(view(thread))?.sentence).toBe(
      'The agent stopped with an error on buildbox: boom.',
    );
  });

  it('[web-512] keeps the failure whichever side of it the move to Needs me falls', () => {
    const moved = entry('server', 'Moved from running to needs-me.');
    for (const thread of [
      [moved, entry('system', FAILED)],
      [entry('system', FAILED), moved],
    ])
      expect(runErrorOf(view(thread))?.sentence).toBe(
        'The agent stopped with an error on buildbox: boom.',
      );
  });

  it('[web-512] reports nothing for a closed task or once something else happened', () => {
    expect(runErrorOf(view([entry('system', FAILED)], true))).toBeNull();
    expect(
      runErrorOf(view([entry('system', FAILED), entry('server', 'Queued for a fresh run.')])),
    ).toBeNull();
  });
});

describe('taskErrors()', () => {
  const run = runErrorOf(view([entry('system', FAILED)]));

  it('[web-510] has no line without an error', () => {
    expect(taskErrors({ action: null, run: null, refreshFailed: false })).toEqual([]);
  });

  it('[web-510] puts a failed action before the failed run and the failed refresh', () => {
    const errors = taskErrors({ action: 'Nothing was changed.', run, refreshFailed: true });
    expect(errors.map((error) => error.sentence)).toEqual([
      'Nothing was changed.',
      'The agent stopped with an error on buildbox: boom.',
      REFRESH_FAILED,
    ]);
  });
});

describe('eventKindOf()', () => {
  const cases = [
    ['server', 'Moved from todo to running.', { moved: 'running' }],
    ['server', 'Priority normal → high.', 'priority'],
    ['server', 'Start time cleared.', 'clock'],
    ['server', 'Something newer than this app.', 'other'],
    ['system', 'Stopped by you.', 'stop'],
    ['system', 'Paused on laptop: its quick lane needed the slot.', 'pause'],
    ['system', FAILED, 'failure'],
    ['system', 'rumo: watch ci timed out', 'watch'],
    ['system', 'rumo: wait over: its time ran out.', 'watch'],
    ['user', 'Previous title: Rough\n\nPrevious prompt:\n\nrough notes', 'edited'],
  ] as const;
  for (const [author, body, kind] of cases) {
    it(`[web-515] marks "${body.slice(0, 30)}" from the ${author}`, () => {
      expect(eventKindOf(author, body)).toEqual(kind);
    });
  }
});
