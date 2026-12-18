import { describe, expect, it } from 'vitest';

import { progressLine, stageName } from '../src/keys/import-progress.js';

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

  it('[web-075] has a stage name for every account table', () => {
    expect(stageName('task_dependency')).toBe('task dependencies');
    expect(stageName('task_pr')).toBe('pull requests');
    expect(stageName('transcript_event')).toBe('transcript entries');
    expect(stageName('legacy_dirs')).toBe('old directory lists');
    expect(stageName('shared_agents')).toBe('agents');
  });
});
