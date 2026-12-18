import { PRIORITIES, TASK_STATUSES } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { parseServerEvent } from '../src/routes/task/server-event-model.js';

describe('parseServerEvent()', () => {
  it.each(TASK_STATUSES)('reads %s as both ends of a move', (status) => {
    expect(parseServerEvent(`Moved from ${status} to todo.`)).toEqual({
      type: 'moved',
      from: status,
      to: 'todo',
    });
    expect(parseServerEvent(`Moved from todo to ${status}.`)).toEqual({
      type: 'moved',
      from: 'todo',
      to: status,
    });
  });

  it.each(PRIORITIES)('reads %s as both ends of a priority change', (priority) => {
    expect(parseServerEvent(`Priority ${priority} → normal.`)).toEqual({
      type: 'priority',
      from: priority,
      to: 'normal',
    });
    expect(parseServerEvent(`Priority normal → ${priority}.`)).toEqual({
      type: 'priority',
      from: 'normal',
      to: priority,
    });
  });

  it.each([
    'Moved from Todo to Running.',
    'Moved from todo to nowhere.',
    'Moved from todo to running',
    'Moved from todo to running. Extra',
    'Priority normal -> urgent.',
    'Priority Normal → Urgent.',
    'Marked done.',
    'Start time set to 2026-12-18T10:00:00.000Z.',
    '',
  ])('leaves %j as plain text', (body) => {
    expect(parseServerEvent(body)).toBeNull();
  });
});
