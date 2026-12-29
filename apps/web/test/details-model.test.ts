import type { TaskStatus } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { homePath } from '../src/components/runs-on/index.js';
import {
  contextSummary,
  laneOptions,
  lockLine,
  placeTarget,
  pullRequestSummary,
  settingsLocks,
  trimLabel,
} from '../src/routes/task/details-model.js';
import type { Lane } from '../src/tasks/catalog-model.js';
import type { TaskPr } from '../src/routes/task/task-model.js';

const lane = (name: string): Lane => ({ name, default: false });

const pr = (state: TaskPr['state']): TaskPr => ({
  id: String(Math.random()),
  label: 'pr',
  url: null,
  state,
});

describe('pullRequestSummary()', () => {
  it('counts only the states present, in the order open, merged, closed', () => {
    expect(pullRequestSummary([pr('closed'), pr('open'), pr('open'), pr('merged')])).toBe(
      '2 open, 1 merged, 1 closed',
    );
    expect(pullRequestSummary([pr('merged')])).toBe('1 merged');
  });

  it('gives the count alone when no state is known', () => {
    expect(pullRequestSummary([pr(null), pr(null)])).toBe('2');
  });
});

describe('laneOptions()', () => {
  const byMachine = new Map([
    ['laptop', [lane('fast'), lane('slow')]],
    ['mini', [lane('slow'), lane('gpu')]],
  ]);
  const names = (options: ReturnType<typeof laneOptions>) => options.map((option) => option.label);

  it('lists the pinned machine lanes, or the union of every machine when unpinned', () => {
    expect(names(laneOptions(byMachine, 'laptop', null))).toEqual(['Any lane', 'fast', 'slow']);
    expect(names(laneOptions(byMachine, null, null))).toEqual(['Any lane', 'fast', 'slow', 'gpu']);
  });

  it('keeps a requested lane the catalogs no longer list', () => {
    expect(names(laneOptions(byMachine, 'laptop', 'old'))).toEqual([
      'Any lane',
      'fast',
      'slow',
      'old',
    ]);
  });

  it('offers any lane and the current one when no lane is reported', () => {
    expect(names(laneOptions(new Map(), null, null))).toEqual(['Any lane']);
    expect(names(laneOptions(byMachine, 'unknown', 'old'))).toEqual(['Any lane', 'old']);
  });
});

describe('small texts', () => {
  it('names the target of a placement', () => {
    expect(placeTarget('laptop', '/work/repo')).toBe('laptop · /work/repo');
    expect(placeTarget('laptop', null)).toBe('laptop');
    expect(placeTarget(null, null)).toBe('any machine');
  });

  it('shortens the home folder and leaves any other path', () => {
    const under = (root: string, ...rest: string[]) => ['', root, 'alex', ...rest].join('/');
    expect(homePath(under('Users', 'code', 'rumo'))).toBe('~/code/rumo');
    expect(homePath(under('home'))).toBe('~');
    expect(homePath('/srv/work/rumo')).toBe('/srv/work/rumo');
  });

  it('rejects an empty or repeated new label and trims the rest', () => {
    expect(trimLabel('  ', ['a'])).toBeNull();
    expect(trimLabel('a', ['a'])).toBeNull();
    expect(trimLabel(' b ', ['a'])).toBe('b');
  });
});

describe('contextSummary()', () => {
  it('[web-414] gives the percentage with a limit and the tokens without one', () => {
    expect(contextSummary({ used: 85_208, limit: { window: 1_000_000, percent: 8.5 } })).toBe(
      '8.5% of 1M tokens used',
    );
    expect(contextSummary({ used: 85_208, limit: null })).toBe('85.2k tokens used');
  });
});

describe('the lock line', () => {
  const line = (status: TaskStatus, scheduleId: string | null = null): string | null =>
    lockLine(settingsLocks({ status, scheduleId }));

  it('[web-519] says nothing while every setting may change', () => {
    expect(line('todo')).toBeNull();
  });

  it('[web-519] names one locked setting', () => {
    expect(line('todo', 's1')).toBe('Project: A schedule’s task stays in its schedule’s project');
  });

  it('[web-519] names several settings once under their shared reason', () => {
    expect(line('running', 's1')).toBe(
      'Project, Running on, Lane: Locked while the task is running',
    );
    expect(line('waiting')).toBe('Project, Runs on: Locked while the task is waiting');
  });

  it('[web-519] gives each different reason its own sentence', () => {
    expect(
      lockLine([
        { name: 'Project', reason: 'One' },
        { name: 'Lane', reason: 'Two' },
        { name: 'Runs on', reason: 'One' },
      ]),
    ).toBe('Project, Runs on: One. Lane: Two');
  });
});
