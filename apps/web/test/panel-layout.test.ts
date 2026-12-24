import { describe, expect, it } from 'vitest';

import { taskMenuActions, type MenuActionId } from '../src/routes/task/action-model.js';
import {
  composerLayout,
  composerState,
  type ComposerActionId,
  type ComposerState,
  type ComposerStateInput,
} from '../src/routes/task/composer/composer-layout.js';

type StateTask = ComposerStateInput['task'];

const task = (status: StateTask['status'], extra: Partial<StateTask> = {}): StateTask => ({
  status,
  closed: false,
  proposed: false,
  next: 'fresh',
  ...extra,
});

type Ids = readonly ComposerActionId[];

interface Line {
  readonly state: ComposerState;
  readonly placeholder: string;
  readonly desktop: Ids;
  readonly menu: Ids;
  readonly phone: Ids;
  readonly written?: ComposerActionId;
}

const NOTE = 'Add a note to this task…';
const LIVE = 'Message the running agent…';
const REPLY = 'Reply to the agent…';

const LINES: readonly Line[] = [
  {
    state: 'needsMe',
    placeholder: REPLY,
    desktop: ['comment', 'markDone', 'sendAndContinue'],
    menu: ['comment'],
    phone: ['markDone', 'sendAndContinue'],
  },
  {
    state: 'done',
    placeholder: REPLY,
    desktop: ['comment', 'sendAndContinue'],
    menu: ['comment'],
    phone: ['sendAndContinue'],
  },
  {
    state: 'question',
    placeholder: 'Answer in your own words, or add a note…',
    desktop: ['dismiss', 'submitAnswer'],
    menu: [],
    phone: ['dismiss', 'submitAnswer'],
  },
  {
    state: 'running',
    placeholder: LIVE,
    desktop: ['comment', 'stop', 'stopAndSend', 'takeBack', 'send'],
    menu: ['comment', 'stopAndSend', 'takeBack'],
    phone: ['stop', 'send'],
  },
  {
    state: 'stopping',
    placeholder: LIVE,
    desktop: ['comment', 'stop', 'stopAndSend', 'takeBack', 'send'],
    menu: ['comment', 'stopAndSend', 'takeBack'],
    phone: ['stop', 'send'],
  },
  {
    state: 'waiting',
    placeholder: REPLY,
    desktop: ['comment', 'sendAndContinue', 'wakeNow'],
    menu: ['comment'],
    phone: ['sendAndContinue', 'wakeNow'],
    written: 'sendAndContinue',
  },
  {
    state: 'todoResuming',
    placeholder: 'Add a note. The task resumes with the message already queued.',
    desktop: ['comment'],
    menu: [],
    phone: ['comment'],
  },
  {
    state: 'todoBlocked',
    placeholder: NOTE,
    desktop: ['comment', 'startAnyway'],
    menu: [],
    phone: ['comment', 'startAnyway'],
    written: 'comment',
  },
  {
    state: 'todoBlockedDelayed',
    placeholder: NOTE,
    desktop: ['comment', 'runNow', 'startAnyway'],
    menu: [],
    phone: ['comment', 'runNow', 'startAnyway'],
    written: 'comment',
  },
  {
    state: 'todoDelayed',
    placeholder: NOTE,
    desktop: ['comment', 'runNow'],
    menu: [],
    phone: ['comment', 'runNow'],
    written: 'comment',
  },
  { state: 'todo', placeholder: NOTE, desktop: ['comment'], menu: [], phone: ['comment'] },
  {
    state: 'backlog',
    placeholder: NOTE,
    desktop: ['comment', 'moveToTodo'],
    menu: [],
    phone: ['comment', 'moveToTodo'],
    written: 'comment',
  },
  {
    state: 'proposal',
    placeholder: NOTE,
    desktop: ['discard', 'comment', 'start'],
    menu: [],
    phone: ['discard', 'comment', 'start'],
    written: 'comment',
  },
  {
    state: 'closed',
    placeholder: 'Write to the agent. Sending reopens the task…',
    desktop: ['reopenAndSend', 'reopen'],
    menu: [],
    phone: ['reopenAndSend', 'reopen'],
    written: 'reopenAndSend',
  },
  {
    state: 'closedProposal',
    placeholder: NOTE,
    desktop: ['comment', 'reopen'],
    menu: [],
    phone: ['comment', 'reopen'],
    written: 'comment',
  },
];

describe('composerLayout()', () => {
  it.each(LINES)('[web-114] lays out $state on a desktop and on a phone', (line) => {
    const lay = (phone: boolean, hasText: boolean) =>
      composerLayout(line.state, { phone, hasText, quiet: true });
    const shown = (phone: boolean) => {
      const layout = lay(phone, false);
      return [...layout.start, ...layout.end];
    };

    expect(lay(false, false)).toMatchObject({ placeholder: line.placeholder, menu: [] });
    expect(shown(false)).toEqual(line.desktop);
    expect(lay(true, false).menu).toEqual(line.menu);
    expect(shown(true)).toEqual(line.phone);
    expect(lay(false, false).primary).toBe(line.desktop.at(-1));
    const written = lay(false, true);
    expect(written.primary).toBe(line.written ?? line.desktop.at(-1));
    expect([...written.start, ...written.end]).toEqual(line.desktop);
  });

  it('[web-050] offers Take back only once the run has been quiet', () => {
    const layout = composerLayout('running', { phone: false, hasText: false, quiet: false });

    expect(layout.end).toEqual(['comment', 'stop', 'stopAndSend', 'send']);
  });
});

describe('composerState()', () => {
  const resting = { question: false, blocked: false, delayed: false };
  it.each([
    ['needsMe', {}, task('needs-me')],
    ['done', {}, task('done')],
    ['question', { question: true }, task('needs-me')],
    ['running', {}, task('running')],
    ['stopping', {}, task('running', { stopRequested: true })],
    ['waiting', {}, task('waiting')],
    ['todo', {}, task('todo')],
    ['todoResuming', {}, task('todo', { next: 'resume' })],
    ['todoBlocked', { blocked: true }, task('todo', { next: 'resume' })],
    ['todoBlockedDelayed', { blocked: true, delayed: true }, task('todo')],
    ['todoDelayed', { delayed: true }, task('todo')],
    ['backlog', { blocked: true }, task('backlog')],
    ['proposal', {}, task('backlog', { proposed: true })],
    ['closed', {}, task('running', { closed: true })],
    ['closedProposal', {}, task('backlog', { closed: true, proposed: true })],
  ] as const)('[web-114] reads %s', (state, flags, input) => {
    expect(composerState({ ...resting, ...flags, task: input })).toBe(state);
  });
});

const MENUS: readonly (readonly [string, StateTask, boolean, readonly MenuActionId[]])[] = [
  ['needs me', task('needs-me'), false, ['markDone', 'rerun', 'moveToBacklog', 'close']],
  ['done', task('done'), false, ['rerun', 'moveToBacklog', 'close']],
  ['running', task('running'), false, ['stop']],
  ['waiting', task('waiting'), false, ['stop']],
  ['a Todo task that resumes', task('todo'), true, ['stop']],
  ['a queued Todo task', task('todo'), false, []],
  ['backlog', task('backlog'), false, []],
  ['a proposal', task('backlog', { proposed: true }), false, []],
  ['closed', task('needs-me', { closed: true }), false, []],
];

describe('taskMenuActions()', () => {
  for (const [name, input, stoppable, actions] of MENUS) {
    it(`[web-511] offers the state actions of ${name} in the top menu`, () => {
      expect(taskMenuActions(input, stoppable)).toEqual(actions);
    });
  }
});
