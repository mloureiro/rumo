import { describe, expect, it } from 'vitest';

import {
  closedNote,
  eventText,
  stopNoteOf,
  topTagsOf,
  topTimeOf,
} from '../src/routes/task/task-top-model.js';
import type { TaskView, ThreadEntry } from '../src/routes/task/task-model.js';

const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const at = (offset: number) => new Date(NOW + offset).toISOString();

const TASK = {
  status: 'todo',
  closed: false,
  openQuestion: false,
  proposed: false,
  createdBy: 'user',
  autoDone: false,
  scheduleId: null,
  borrowed: false,
  paused: false,
  started: false,
  next: 'fresh',
  waitCheck: false,
  updatedAt: at(-HOUR),
};

const note = (id: string, author: string, body: string, createdAt: string) =>
  ({ note: { id, author, createdAt }, body }) as unknown as ThreadEntry;

const viewOf = (
  task: Record<string, unknown>,
  rest: { thread?: readonly ThreadEntry[]; watches?: readonly unknown[] } = {},
) =>
  ({
    task: { ...TASK, ...task },
    thread: rest.thread ?? [],
    watches: rest.watches ?? [],
    dependencies: [],
  }) as unknown as TaskView;

const timeOf = (view: TaskView) => topTimeOf(view, NOW)?.text ?? null;

describe('topTimeOf()', () => {
  it('[web-037] dates Needs me from the last move into it, not from later notes', () => {
    const thread = [
      note('n1', 'server', 'Moved from running to needs-me.', at(-3 * HOUR)),
      note('n2', 'user', 'A comment', at(-HOUR)),
    ];

    expect(timeOf(viewOf({ status: 'needs-me' }, { thread }))).toBe('since 3 h ago');
  });

  it('[web-037] dates Needs me from the last report of a run when no move was written', () => {
    const thread = [
      note('n1', 'system', 'Run failed: boom.', at(-2 * HOUR)),
      note('n2', 'user', 'A comment', at(-HOUR)),
    ];

    expect(timeOf(viewOf({ status: 'needs-me' }, { thread }))).toBe('since 2 h ago');
  });

  it.each([
    ['a run that acts', { status: 'running', lastActiveAt: at(-60_000) }, 'active 1 min ago'],
    ['a stopping run', { status: 'running', stopRequested: true }, 'Stopping'],
    ['a run with no sign yet', { status: 'running', lastActiveAt: null }, 'no activity yet'],
    ['a queued task', { status: 'todo' }, 'queued'],
    ['a start already due', { status: 'todo', notBefore: at(-HOUR) }, 'queued'],
    ['a delayed start', { status: 'todo', notBefore: at(2 * HOUR) }, 'starts in 2 h'],
    [
      'a task with a check',
      { status: 'waiting', waitCheck: true, wakeAt: at(2 * HOUR) },
      'checks, wakes in 2 h',
    ],
    ['the backlog', { status: 'backlog' }, null],
  ])('[web-037] says when for %s', (_name, task, text) => {
    expect(timeOf(viewOf(task))).toBe(text);
  });

  it('[web-037] dates a closed task from its closing event', () => {
    const thread = [note('n1', 'server', 'Closed.', at(-5 * HOUR))];

    expect(timeOf(viewOf({ status: 'done', closed: true }, { thread }))).toBe('closed 5 h ago');
  });
});

describe('topTagsOf()', () => {
  it('[web-037] tags only what is true of the task', () => {
    const labels = (task: Record<string, unknown>, watches: readonly unknown[] = []) =>
      topTagsOf(viewOf(task, { watches })).map((tag) => tag.label);

    expect(labels({})).toEqual([]);
    expect(labels({ status: 'needs-me', openQuestion: true })).toEqual(['Question']);
    expect(labels({ createdBy: 'agent', proposed: true })).toEqual(['Proposed']);
    expect(labels({ createdBy: 'agent' })).toEqual(['Started by agent']);
    expect(labels({ scheduleId: 's1', autoDone: true }, [{}, {}])).toEqual([
      'Auto-done',
      '2 watches',
      'Repeat',
    ]);
    expect(labels({ status: 'todo', paused: true, borrowed: true })).toEqual(['Paused']);
    expect(labels({ status: 'running', paused: true, borrowed: true })).toEqual(['Borrowed']);
  });
});

describe('eventText()', () => {
  it('[web-515] writes a start time as people read it', () => {
    const text = eventText('Start time set to 2026-12-22T08:00:00.000Z.', NOW);

    expect(text).toMatch(/^Start time set to .*22.*\d{1,2}:\d{2}/);
    expect(text).not.toContain('T08');
    expect(eventText('Start time cleared.', NOW)).toBe('Start time cleared.');
  });

  it('[web-515] leaves the name of the CLI out of what it wrote', () => {
    expect(eventText('rumo: watch CI timed out', NOW)).toBe('Watch CI timed out');
  });
});

describe('stopNoteOf()', () => {
  const sent = (offset: number) => [note('n1', 'user', 'Stop here', at(offset))];

  it('[web-050] names the message sent with the stop', () => {
    const stopping = { status: 'running', stopRequested: true, updatedAt: at(0) };

    expect(stopNoteOf(viewOf(stopping, { thread: sent(0) }))).toBe('n1');
    expect(stopNoteOf(viewOf(stopping, { thread: sent(-HOUR) }))).toBeNull();
    expect(
      stopNoteOf(viewOf({ ...stopping, stopRequested: false }, { thread: sent(0) })),
    ).toBeNull();
  });
});

describe('closedNote()', () => {
  const closed = (ago: number, task: Record<string, unknown> = {}) =>
    viewOf(
      { status: 'done', closed: true, started: true, next: 'resume', ...task },
      { thread: [note('n1', 'server', 'Closed.', at(-ago))] },
    );

  it('[web-517] says when the transcript of a closed task goes', () => {
    expect(closedNote(closed(2 * DAY), 1, NOW)).toBe('Transcript is deleted in 12 d.');
    expect(closedNote(closed(20 * DAY), 0, NOW)).toBe(
      'Transcript deleted 14 days after the task closed.',
    );
  });

  it('[web-517] says nothing of a transcript that never was, nor of an open task', () => {
    expect(closedNote(closed(2 * DAY, { started: false }), 0, NOW)).toBeNull();
    expect(closedNote(viewOf({ status: 'done', started: true }), 1, NOW)).toBeNull();
  });
});
