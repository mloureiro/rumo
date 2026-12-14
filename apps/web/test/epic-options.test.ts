import { describe, expect, it } from 'vitest';

import { epicOptions } from '../src/epics/index.js';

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

  it('[web-141] reads Loading epics, never Unknown epic, for a missing id while the list is pending', () => {
    expect(
      epicOptions(epics, 'p1', 'gone', { pending: true }).map((option) => option.label),
    ).toEqual(['No epic', 'Launch', 'Loading epics']);
  });

  it('[web-142] also offers a closed epic that is not the current value when asked to', () => {
    expect(
      epicOptions(epics, 'p1', null, { alsoOffer: 'e2' }).map((option) => option.label),
    ).toEqual(['No epic', 'Launch', 'Retired · closed']);
  });
});
