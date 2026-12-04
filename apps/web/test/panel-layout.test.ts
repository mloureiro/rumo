import { describe, expect, it } from 'vitest';

import {
  panelLayout,
  type PanelActionId,
  type PanelLayoutInput,
  type PanelTask,
} from '../src/routes/task/action-model.js';

const task = (status: PanelTask['status'], extra: Partial<PanelTask> = {}): PanelTask => ({
  status,
  closed: false,
  createdBy: 'user',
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
    more: ['rerun', 'moveToBacklog', 'close'],
    hint: true,
    end: ['comment', 'markDone', 'sendAndContinue'],
  },
  {
    name: 'a Needs me task on a phone moves Comment into More and drops the hint',
    input: { task: task('needs-me'), phone: true },
    more: ['comment', 'rerun', 'moveToBacklog', 'close'],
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
    name: 'a Todo task that resumes can be stopped from More',
    input: { task: task('todo'), stoppable: true, delayed: true },
    more: ['stop'],
    hint: false,
    end: ['comment', 'runNow'],
  },
  {
    name: 'a waiting task',
    input: { task: task('waiting') },
    more: ['stop'],
    hint: false,
    end: ['comment', 'sendAndContinue', 'wakeNow'],
  },
  {
    name: 'a waiting task on a phone moves Comment into More',
    input: { task: task('waiting'), phone: true },
    more: ['comment', 'stop'],
    hint: false,
    end: ['sendAndContinue', 'wakeNow'],
  },
  {
    name: 'a proposal starts with Discard and ends with Start',
    input: { task: task('backlog', { createdBy: 'agent' }) },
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
        stoppable: false,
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
