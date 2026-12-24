import { describe, expect, it } from 'vitest';

import {
  panelLayout,
  taskMenuActions,
  type MenuActionId,
  type PanelActionId,
  type PanelLayoutInput,
  type PanelTask,
} from '../src/routes/task/action-model.js';

const task = (status: PanelTask['status'], extra: Partial<PanelTask> = {}): PanelTask => ({
  status,
  closed: false,
  proposed: false,
  ...extra,
});

interface Case {
  readonly name: string;
  readonly input: Partial<PanelLayoutInput> & { readonly task: PanelTask };
  readonly start?: readonly PanelActionId[];
  readonly more: readonly PanelActionId[];
  readonly hint: boolean;
  readonly end: readonly PanelActionId[];
}

const CASES: readonly Case[] = [
  {
    name: 'a Needs me task',
    input: { task: task('needs-me') },
    more: [],
    hint: true,
    end: ['comment', 'markDone', 'sendAndContinue'],
  },
  {
    name: 'a Needs me task on a phone moves Comment into More and drops the hint',
    input: { task: task('needs-me'), phone: true },
    more: ['comment'],
    hint: false,
    end: ['markDone', 'sendAndContinue'],
  },
  {
    name: 'a running task',
    input: { task: task('running') },
    more: [],
    hint: true,
    end: ['comment', 'stop', 'stopAndSend', 'send'],
  },
  {
    name: 'a running task on a phone keeps Stop and Comment in More',
    input: { task: task('running'), phone: true },
    more: ['comment', 'stop'],
    hint: false,
    end: ['stopAndSend', 'send'],
  },
  {
    name: 'a Backlog task',
    input: { task: task('backlog') },
    more: [],
    hint: false,
    end: ['comment', 'moveToTodo'],
  },
  {
    name: 'a queued Todo task makes Comment the primary',
    input: { task: task('todo') },
    more: [],
    hint: false,
    end: ['comment'],
  },
  {
    name: 'a delayed Todo task',
    input: { task: task('todo'), delayed: true },
    more: [],
    hint: false,
    end: ['comment', 'runNow'],
  },
  {
    name: 'a waiting task',
    input: { task: task('waiting') },
    more: [],
    hint: false,
    end: ['comment', 'sendAndContinue', 'wakeNow'],
  },
  {
    name: 'a waiting task on a phone moves Comment into More',
    input: { task: task('waiting'), phone: true },
    more: ['comment'],
    hint: false,
    end: ['sendAndContinue', 'wakeNow'],
  },
  {
    name: 'a proposal starts with Discard and ends with Start',
    input: { task: task('backlog', { proposed: true }) },
    start: ['discard'],
    more: [],
    hint: false,
    end: ['comment', 'start'],
  },
  {
    name: 'a closed task',
    input: { task: task('done', { closed: true }) },
    more: [],
    hint: false,
    end: ['reopen'],
  },
];

describe('panelLayout()', () => {
  for (const entry of CASES) {
    it(`[web-114] lays out ${entry.name}`, () => {
      const layout = panelLayout({
        delayed: false,
        phone: false,
        ...entry.input,
      });

      expect(layout).toEqual({
        start: entry.start ?? [],
        more: entry.more,
        hint: entry.hint,
        end: entry.end,
      });
    });
  }
});

const MENUS: readonly (readonly [string, PanelTask, boolean, readonly MenuActionId[]])[] = [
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
