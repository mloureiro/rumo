import { describe, expect, it } from 'vitest';

import { choiceStands } from '../src/epics/epic-filter.js';

describe('epic choice guard', () => {
  const epics = [
    { id: 'e1', projectId: 'p1' },
    { id: 'e2', projectId: 'p2' },
  ];

  it.each([
    ['the epic exists in the chosen project', { projectId: 'p1', epicId: 'e1' }, 'p1', true],
    ['the epic is gone', { projectId: 'p1', epicId: 'e9' }, 'p1', false],
    [
      'the epic belongs to another project than the chosen one',
      { projectId: 'p1', epicId: 'e2' },
      'p1',
      false,
    ],
    ['another project is chosen now', { projectId: 'p1', epicId: 'e1' }, 'p2', false],
    ['no project is chosen', { projectId: 'p1', epicId: 'e1' }, null, false],
  ])('[web-139] a stored choice stands only when %s', (_name, choice, projectId, stands) => {
    expect(choiceStands(choice, epics, projectId)).toBe(stands);
  });
});
