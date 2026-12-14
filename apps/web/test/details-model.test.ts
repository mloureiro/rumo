import { describe, expect, it } from 'vitest';

import {
  detailsSummary,
  epicOptions,
  labelsSummary,
  laneOptions,
  placeTarget,
  pullRequestSummary,
  trimLabel,
} from '../src/routes/task/details-model.js';
import type { Lane } from '../src/routes/task/catalog-model.js';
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

describe('epicOptions()', () => {
  const entry = (id: string, projectId: string, label: string, closed = false) => ({
    id,
    projectId,
    label,
    name: label,
    icon: null,
    closed,
    createdAt: '2026-12-14T00:00:00.000Z',
  });
  const epics = [
    entry('e1', 'p1', 'Launch'),
    entry('e2', 'p1', 'Retired', true),
    entry('e3', 'p2', 'Elsewhere'),
  ];
  const labels = (current: string | null, projectId = 'p1'): string[] =>
    epicOptions(epics, projectId, current).map((option) => option.label);

  it('[web-141] lists No epic and the open epics of the project, in the order given', () => {
    expect(labels(null)).toEqual(['No epic', 'Launch']);
    expect(epicOptions(epics, 'p1', null)[0]?.value).toBe('');
  });

  it('[web-141] adds a closed epic only when it is the current value, marked closed', () => {
    expect(labels('e2')).toEqual(['No epic', 'Launch', 'Retired · closed']);
  });

  it('[web-141] names an epic that is not in the list instead of showing its id', () => {
    expect(labels('gone')).toEqual(['No epic', 'Launch', 'Unknown epic']);
    expect(labels(null, 'p3')).toEqual(['No epic']);
  });
});
