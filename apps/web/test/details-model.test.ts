import { describe, expect, it } from 'vitest';

import {
  contextSummary,
  detailsSummary,
  followUpsSummary,
  labelsSummary,
  laneOptions,
  placeTarget,
  pullRequestSummary,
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

describe('detailsSummary()', () => {
  it('names the machine, the model and the effort', () => {
    expect(detailsSummary({ machine: 'laptop', model: 'opus', effort: 'high' }, null)).toBe(
      'laptop, Opus, high effort',
    );
  });

  it('leaves out what is default and falls back to Any machine', () => {
    expect(detailsSummary({ machine: null, model: null, effort: null }, null)).toBe('Any machine');
    expect(detailsSummary({ machine: 'laptop', model: null, effort: 'low' }, null)).toBe(
      'laptop, low effort',
    );
  });

  it('shows a model outside the aliases by its value', () => {
    expect(detailsSummary({ machine: null, model: 'claude-x', effort: null }, null)).toBe(
      'Any machine, claude-x',
    );
  });
});

describe('detailsSummary() with an offline machine', () => {
  it('writes offline after the machine and keeps the rest', () => {
    expect(
      detailsSummary({ machine: 'laptop', model: 'opus', effort: 'high' }, { lastSeenAt: 1_000 }),
    ).toBe('laptop offline, Opus, high effort');
  });
});

describe('detailsSummary() with tasks waited for', () => {
  it('[web-146] ends with how many tasks it waits for and says nothing at zero', () => {
    const task = { machine: 'laptop', model: 'opus', effort: 'high' } as const;
    expect(detailsSummary(task, null, 2)).toBe('laptop, Opus, high effort, waits for 2');
    expect(detailsSummary(task, { lastSeenAt: 1_000 }, 1)).toBe(
      'laptop offline, Opus, high effort, waits for 1',
    );
    expect(detailsSummary(task, null, 0)).toBe('laptop, Opus, high effort');
  });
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
  const names = (options: ReturnType<typeof laneOptions>) => options?.map((option) => option.label);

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

  it('is null when no lane is reported, so the free text field shows', () => {
    expect(laneOptions(new Map(), null, null)).toBeNull();
    expect(laneOptions(byMachine, 'unknown', null)).toBeNull();
  });
});

describe('small texts', () => {
  it('names the target of a placement', () => {
    expect(placeTarget('laptop', '/work/repo')).toBe('laptop · /work/repo');
    expect(placeTarget('laptop', null)).toBe('laptop');
    expect(placeTarget(null, null)).toBe('any machine');
  });

  it('lists label names or None', () => {
    expect(labelsSummary(['a', 'b'])).toBe('a, b');
    expect(labelsSummary([])).toBe('None');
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
      '8.5% used',
    );
    expect(contextSummary({ used: 85_208, limit: null })).toBe('85.2k tokens used');
  });
});

describe('followUpsSummary()', () => {
  it.each([
    [0, 0, false, 'None'],
    [0, 0, true, 'Start by themselves'],
    [4, 0, false, '4'],
    [3, 2, false, '3, 2 proposed'],
    [4, 0, true, '4, start by themselves'],
    [3, 2, true, '3, 2 proposed, start by themselves'],
  ])(
    '[web-465] %s follow-ups with %s open proposals and the switch %s read %s',
    (total, proposed, on, expected) => {
      expect(followUpsSummary(total, proposed, on)).toBe(expected);
    },
  );
});
