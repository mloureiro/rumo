import { describe, expect, it } from 'vitest';

import type { EpicEntry } from '../src/epics/fetch-epics.js';
import type { ProjectEntry } from '../src/projects/fetch-projects.js';
import {
  epicColumn,
  projectRows,
  scopeParts,
  serverRows,
  type ScopeServer,
} from '../src/scope/scope-model.js';
import type { BoardCard } from '../src/tasks/card-model.js';

const card = (
  projectId: string,
  status: 'needs-me' | 'todo' | 'backlog',
  extra: { epicId?: string; proposed?: boolean; seen?: boolean } = {},
): BoardCard =>
  ({
    task: {
      projectId,
      status,
      epicId: extra.epicId ?? null,
      proposed: extra.proposed ?? false,
      proposalSeenAt: extra.seen === true ? '2026-01-01T00:00:00Z' : null,
    },
  }) as unknown as BoardCard;

const CARDS = [
  card('p1', 'needs-me', { epicId: 'e1' }),
  card('p1', 'todo', { epicId: 'e1' }),
  card('p1', 'backlog', { proposed: true }),
  card('p1', 'backlog', { proposed: true, seen: true }),
  card('p2', 'needs-me'),
  card('p2', 'backlog', { proposed: true, epicId: 'e3' }),
];

const server = (id: string, extra: Partial<ScopeServer> = {}): ScopeServer => ({
  id,
  name: id.toUpperCase(),
  link: 'online',
  cards: CARDS,
  seenKnown: true,
  ...extra,
});

const project = (id: string, label: string, archived = false): ProjectEntry => ({
  id,
  label,
  name: label,
  icon: null,
  isDefault: false,
  position: 0,
  archived,
  archivedAt: null,
});

const PROJECTS = [project('p1', 'Alpha'), project('p2', 'Bravo'), project('p3', 'Old', true)];

const epic = (id: string, projectId: string, label: string, closed = false): EpicEntry => ({
  id,
  projectId,
  label,
  name: label,
  icon: null,
  createdAt: '2026-01-01T00:00:00Z',
  closed,
  closedAt: closed ? '2026-01-02T00:00:00Z' : null,
  rootTaskId: null,
});

const EPICS = [
  epic('e1', 'p1', 'Launch'),
  epic('e2', 'p1', 'Retired', true),
  epic('e3', 'p2', 'Other'),
];

const counts = (needsMe: number, proposals: number) => ({ needsMe, proposals });

describe('scope model', () => {
  it('[web-551] one server has no server rows', () => {
    expect(serverRows([server('a')], null)).toEqual([]);
  });

  it('[web-551] several servers are offered after All servers, and a silent one shows no count', () => {
    const rows = serverRows([server('a'), server('b', { link: 'silent' })], 'b');
    expect(rows).toEqual([
      { id: null, label: 'All servers', current: false, link: null, counts: counts(2, 2) },
      { id: 'a', label: 'A', current: false, link: 'online', counts: counts(2, 2) },
      { id: 'b', label: 'B', current: true, link: 'silent', counts: counts(0, 0) },
    ]);
    expect(serverRows([server('a'), server('b')], null)[0]).toMatchObject({
      current: true,
      counts: counts(4, 4),
    });
  });

  it('[web-551] projects carry their open tasks and what needs me and is unseen, the chosen one and the others alike', () => {
    const rows = projectRows({
      projects: PROJECTS,
      cards: CARDS,
      seenKnown: true,
      projectId: 'p1',
    });
    expect(rows.map((row) => [row.id, row.label, row.current, row.open, row.counts])).toEqual([
      [null, 'All projects', false, 6, counts(2, 2)],
      ['p1', 'Alpha', true, 4, counts(1, 1)],
      ['p2', 'Bravo', false, 2, counts(1, 1)],
    ]);
  });

  it('[web-551] with no project chosen All projects is current and no task list gives no count', () => {
    const rows = projectRows({
      projects: PROJECTS,
      cards: undefined,
      seenKnown: true,
      projectId: null,
    });
    expect(rows[0]).toMatchObject({ current: true, open: 0, counts: counts(0, 0) });
  });

  it('[web-551] the epics of the chosen project are split into open and closed, with counts on the open ones', () => {
    const column = epicColumn({
      projectId: 'p1',
      epics: EPICS,
      cards: CARDS,
      seenKnown: true,
      epicId: 'e2',
    });
    expect(column.note).toBeNull();
    expect(column.open.map((row) => [row.id, row.current, row.open, row.counts])).toEqual([
      [null, false, null, counts(0, 0)],
      ['e1', false, 2, counts(1, 0)],
    ]);
    expect(column.closed.map((row) => [row.id, row.current, row.open])).toEqual([
      ['e2', true, null],
    ]);
  });

  it('[web-551] with no project the epic column says epics belong to one and offers no row', () => {
    const column = epicColumn({
      projectId: null,
      epics: EPICS,
      cards: CARDS,
      seenKnown: true,
      epicId: null,
    });
    expect(column).toEqual({ note: 'Choose a project to see its epics.', open: [], closed: [] });
  });

  it('[web-550] the scope reads server, project and epic, and leaves out what is not chosen', () => {
    expect(scopeParts({ server: 'Work', project: 'Garden', epic: 'Passkeys' })).toEqual([
      'Work',
      'Garden',
      'Passkeys',
    ]);
    expect(scopeParts({ server: null, project: null, epic: null })).toEqual(['All projects']);
  });
});
