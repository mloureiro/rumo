import type { TaskStatus } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { choiceStands } from '../src/epics/epic-filter.js';
import { STRIP_ORDER, countByStatus, needsMeByEpic } from '../src/epics/epic-counts.js';

const card = (status: TaskStatus, epicId?: string | null) => ({
  task: { status, ...(epicId === undefined ? {} : { epicId }) },
});

describe('epic counts', () => {
  it('[web-140] counts the open tasks of one epic per status and leaves out a status with none', () => {
    const cards = [
      card('needs-me', 'e1'),
      card('todo', 'e1'),
      card('todo', 'e1'),
      card('done', 'e1'),
      card('running', 'e2'),
    ];
    expect([...countByStatus(cards, 'e1')]).toEqual([
      ['needs-me', 1],
      ['todo', 2],
      ['done', 1],
    ]);
    expect(countByStatus(cards, 'e1').has('running')).toBe(false);
    expect(countByStatus([], 'e1').size).toBe(0);
    expect(countByStatus(undefined, 'e1').size).toBe(0);
  });

  it('[web-140] lists the statuses in the strip order, Needs me first and Done last', () => {
    expect(STRIP_ORDER).toEqual(['needs-me', 'running', 'waiting', 'todo', 'backlog', 'done']);
    const cards = STRIP_ORDER.slice()
      .reverse()
      .map((status) => card(status, 'e1'));
    expect([...countByStatus(cards, 'e1').keys()]).toEqual(STRIP_ORDER);
  });

  it('[web-140] counts what needs me per epic across several epics and ignores tasks outside any epic', () => {
    const cards = [
      card('needs-me', 'e1'),
      card('needs-me', 'e1'),
      card('needs-me', 'e2'),
      card('todo', 'e2'),
      card('needs-me'),
      card('needs-me', null),
    ];
    expect([...needsMeByEpic(cards)]).toEqual([
      ['e1', 2],
      ['e2', 1],
    ]);
    expect(needsMeByEpic(undefined).size).toBe(0);
  });
});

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
