import { describe, expect, it } from 'vitest';

import {
  boardWaitsForSetup,
  hasTaskBeyondGuide,
  setupProjectOf,
  setupState,
  type SetupFacts,
  type SetupProject,
} from '../src/setup/index.js';

const HOME: SetupProject = {
  id: 'home',
  isDefault: true,
  archived: false,
  named: false,
  position: 0,
};
const NAMED_HOME: SetupProject = { ...HOME, named: true };
const WORK: SetupProject = {
  id: 'work',
  isDefault: false,
  archived: false,
  named: true,
  position: 1,
};

const fresh: SetupFacts = {
  machines: [],
  projects: [HOME],
  directoryCounts: new Map(),
  tasks: [],
  hasClosedTask: false,
};

const seen = { name: 'laptop', addedAt: 10, lastSeenAt: 20 };
const unseen = { name: 'build-1', addedAt: 30, lastSeenAt: null };
const withDirectory = new Map([['home', 1]]);

describe('setupState', () => {
  it.each([
    [
      'a fresh board',
      fresh,
      'machine',
      { kind: 'todo' },
      { kind: 'waiting-folder' },
      { kind: 'todo' },
    ],
    [
      'a machine added and never seen',
      { ...fresh, machines: [unseen] },
      'machine',
      { kind: 'waiting', machine: 'build-1' },
      { kind: 'waiting-folder' },
      { kind: 'todo' },
    ],
    [
      'the newest of several unseen machines',
      { ...fresh, machines: [unseen, { name: 'older', addedAt: 5, lastSeenAt: null }] },
      'machine',
      { kind: 'waiting', machine: 'build-1' },
      { kind: 'waiting-folder' },
      { kind: 'todo' },
    ],
    [
      'a seen machine with nothing declared',
      { ...fresh, machines: [unseen, seen] },
      'project',
      { kind: 'done' },
      { kind: 'waiting-folder' },
      { kind: 'todo' },
    ],
    [
      'a folder only in the unnamed default project, no task ended',
      { ...fresh, machines: [seen], directoryCounts: withDirectory },
      'project',
      { kind: 'done' },
      { kind: 'todo' },
      { kind: 'todo' },
    ],
    [
      'a folder only in the unnamed default project once a task is done',
      {
        ...fresh,
        machines: [seen],
        directoryCounts: withDirectory,
        tasks: [{ id: 't1', status: 'done', projectId: 'home' }],
      },
      null,
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'done' },
    ],
    [
      'a folder only in the unnamed default project once a task is closed',
      { ...fresh, machines: [seen], directoryCounts: withDirectory, hasClosedTask: true },
      null,
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'done' },
    ],
    [
      'a folder in the default project once it has a name',
      {
        ...fresh,
        machines: [seen],
        projects: [NAMED_HOME],
        directoryCounts: withDirectory,
      },
      'first-task',
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'todo' },
    ],
    [
      'a folder in a named project beside the unnamed default',
      {
        ...fresh,
        machines: [seen],
        projects: [HOME, WORK],
        directoryCounts: new Map([['work', 1]]),
      },
      'first-task',
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'todo' },
    ],
    [
      'a directory only on an archived project',
      {
        ...fresh,
        machines: [seen],
        projects: [{ ...WORK, archived: true }, HOME],
        directoryCounts: new Map([['work', 1]]),
      },
      'project',
      { kind: 'done' },
      { kind: 'todo' },
      { kind: 'todo' },
    ],
    [
      'the first task still running',
      {
        ...fresh,
        machines: [seen],
        projects: [NAMED_HOME],
        directoryCounts: withDirectory,
        tasks: [{ id: 't1', status: 'running', projectId: 'home' }],
      },
      'first-task',
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'running', taskId: 't1', status: 'running' },
    ],
    [
      'a task waiting in another project',
      {
        ...fresh,
        machines: [seen],
        projects: [NAMED_HOME, WORK],
        directoryCounts: withDirectory,
        tasks: [{ id: 't1', status: 'todo', projectId: 'work' }],
      },
      'first-task',
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'todo' },
    ],
    [
      'a task in Backlog',
      {
        ...fresh,
        machines: [seen],
        projects: [NAMED_HOME],
        directoryCounts: withDirectory,
        tasks: [{ id: 't1', status: 'backlog', projectId: 'home' }],
      },
      'first-task',
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'todo' },
    ],
    [
      'a task in Needs me',
      {
        ...fresh,
        machines: [seen],
        directoryCounts: withDirectory,
        tasks: [{ id: 't1', status: 'needs-me', projectId: 'home' }],
      },
      null,
      { kind: 'done' },
      { kind: 'done' },
      { kind: 'done' },
    ],
  ] as const satisfies readonly (readonly [
    string,
    SetupFacts,
    string | null,
    object,
    object,
    object,
  ])[])('[web-264] %s', (_, facts, next, machine, project, firstTask) => {
    const state = setupState(facts);

    expect(state.steps).toEqual({
      account: { kind: 'done' },
      machine,
      project,
      'first-task': firstTask,
    });
    expect(state.next).toBe(next);
  });

  it.each([
    ['nothing has run', fresh, true],
    [
      'a task is in Done',
      { ...fresh, tasks: [{ id: 't', status: 'done', projectId: 'home' }] },
      false,
    ],
    [
      'a task is in Needs me',
      { ...fresh, tasks: [{ id: 't', status: 'needs-me', projectId: 'home' }] },
      false,
    ],
    ['a closed task exists', { ...fresh, hasClosedTask: true }, false],
    [
      'tasks only wait or run',
      {
        ...fresh,
        tasks: [
          { id: 'a', status: 'todo', projectId: 'home' },
          { id: 'b', status: 'running', projectId: 'home' },
        ],
      },
      true,
    ],
  ] as const satisfies readonly (readonly [string, SetupFacts, boolean])[])(
    '[web-265] is guided when %s: %s',
    (_, facts, guided) => {
      expect(setupState(facts).guided).toBe(guided);
    },
  );
});

describe('setupProjectOf', () => {
  it.each([
    ['the default project on a fresh board', [HOME, WORK], new Map(), 'home'],
    [
      'the first project by position that has a directory',
      [WORK, HOME],
      new Map([['work', 2]]),
      'work',
    ],
    [
      'the lowest position when several have one',
      [WORK, HOME],
      new Map([
        ['work', 1],
        ['home', 1],
      ]),
      'home',
    ],
    [
      'an unarchived project over an archived one with a directory',
      [{ ...WORK, archived: true }, HOME],
      new Map([['work', 1]]),
      'home',
    ],
    ['no project at all', [], new Map(), null],
  ] as const satisfies readonly (readonly [
    string,
    readonly SetupProject[],
    ReadonlyMap<string, number>,
    string | null,
  ])[])('[web-264] picks %s', (_, projects, counts, expected) => {
    expect(setupProjectOf(projects, counts)).toBe(expected);
  });
});

describe('hasTaskBeyondGuide', () => {
  it.each([
    ['no open task', [], 'say-hi', false],
    ['only the task the guide created', ['say-hi'], 'say-hi', false],
    ['a task created elsewhere beside the guide task', ['say-hi', 'other'], 'say-hi', true],
    ['a task created elsewhere before the guide created one', ['other'], null, true],
  ])('%s', (_name, ids, guideTaskId, expected) => {
    expect(hasTaskBeyondGuide(ids, guideTaskId)).toBe(expected);
  });
});

describe('boardWaitsForSetup', () => {
  const base = { setupResolved: false, setupUnavailable: false, skipped: false, several: false };

  it.each([
    ['the set-up state is still unresolved', base, true],
    [
      'a set-up query failed or the server cannot answer them',
      { ...base, setupUnavailable: true },
      false,
    ],
    ['the set-up state has resolved', { ...base, setupResolved: true }, false],
    ['the owner skipped set-up for the session', { ...base, skipped: true }, false],
    ['several servers are shown, which never get the guide', { ...base, several: true }, false],
  ])('%s', (_name, facts, expected) => {
    expect(boardWaitsForSetup(facts)).toBe(expected);
  });
});
