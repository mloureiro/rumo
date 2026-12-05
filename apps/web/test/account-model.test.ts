import { describe, expect, it } from 'vitest';

import { deletionSummary } from '../src/routes/settings/account-model.js';

const zero = { tasks: 0, schedules: 0, machines: 0, notes: 0, running: 0 };

describe('deletionSummary', () => {
  it('[web-075] counts each kind in the singular at one and the plural otherwise', () => {
    expect(deletionSummary(zero)).toBe('0 tasks, 0 schedules, 0 machines and 0 notes.');
    expect(deletionSummary({ ...zero, tasks: 1, schedules: 1, machines: 1, notes: 1 })).toBe(
      '1 task, 1 schedule, 1 machine and 1 note.',
    );
  });

  it('[web-075] says how many tasks are running with the verb that agrees', () => {
    expect(deletionSummary({ ...zero, running: 1 })).toMatch(/ 1 task is running\.$/);
    expect(deletionSummary({ ...zero, running: 3 })).toMatch(/ 3 tasks are running\.$/);
  });
});
