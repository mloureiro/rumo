import { MantineProvider } from '@mantine/core';
import { act, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ImportProgress } from '../src/keys/ImportProgress.js';
import { progressLine, stageName, type ImportProgressReport } from '../src/keys/import-progress.js';

const SECOND = 1000;

const mount = (progress: ImportProgressReport | null) => {
  const view = (current: ImportProgressReport | null) =>
    createElement(
      MantineProvider,
      { env: 'test' },
      createElement(ImportProgress, { progress: current }),
    );
  const { rerender } = render(view(progress));
  return (next: ImportProgressReport | null) => rerender(view(next));
};

const elapse = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('ImportProgress', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('[web-075] shows the line and the bar a second after a progress is given, and a later progress waits its own second', () => {
    const first: ImportProgressReport = { stage: 'task', sent: 1, total: 4 };
    const update = mount(first);

    elapse(SECOND - 1);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();

    elapse(1);
    expect(screen.getByRole('status')).toHaveTextContent('Importing tasks: 1 of 4 rows');
    expect(screen.getByRole('progressbar', { name: 'Import progress' })).toBeInTheDocument();

    update(null);
    expect(screen.queryByRole('status')).toBeNull();

    update({ stage: 'note', sent: 2, total: 4 });
    elapse(SECOND - 1);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();

    elapse(1);
    expect(screen.getByRole('status')).toHaveTextContent('Importing notes: 2 of 4 rows');
  });
});

describe('progressLine()', () => {
  it('[web-075] names the table being sent and counts the rows with a thousands separator', () => {
    expect(progressLine({ stage: 'task', sent: 2000, total: 5400 })).toBe(
      'Importing tasks: 2,000 of 5,400 rows',
    );
  });

  it('[web-075] names the second task pass and keeps the first pass count', () => {
    expect(progressLine({ stage: 'open-questions', sent: 5400, total: 5400 })).toBe(
      'Restoring open questions: 5,400 of 5,400 rows',
    );
  });

  it('[web-075] says row for a file of one row and rows for the rest', () => {
    expect(progressLine({ stage: 'project', sent: 0, total: 1 })).toBe(
      'Importing projects: 0 of 1 row',
    );
    expect(progressLine({ stage: 'project', sent: 1, total: 1 })).toBe(
      'Importing projects: 1 of 1 row',
    );
    expect(progressLine({ stage: 'project', sent: 0, total: 0 })).toBe(
      'Importing projects: 0 of 0 rows',
    );
  });

  it('[web-075] names a stage by a word other than its table name where they differ', () => {
    expect(stageName('task_dependency')).toBe('task dependencies');
    expect(stageName('task_pr')).toBe('pull requests');
    expect(stageName('transcript_event')).toBe('transcript entries');
    expect(stageName('legacy_dirs')).toBe('old directory lists');
    expect(stageName('shared_agents')).toBe('agents');
  });
});
