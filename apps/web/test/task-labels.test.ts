import { describe, expect, it } from 'vitest';

import { untilText } from '../src/routes/task/action-model.js';
import { parsePr, prLabelOf } from '../src/routes/task/task-model.js';

describe('prLabelOf()', () => {
  it('[web-040] reads a GitHub pull request URL as owner/repo#number', () => {
    expect(prLabelOf('https://github.com/acme/rumo/pull/191')).toBe('acme/rumo#191');
    expect(prLabelOf('https://www.github.com/acme/rumo/pull/7/files?diff=split#top')).toBe(
      'acme/rumo#7',
    );
  });

  it('[web-040] leaves any other address as it is', () => {
    expect(prLabelOf('https://example.test/pr/1')).toBe('https://example.test/pr/1');
    expect(prLabelOf('https://github.com/acme/rumo/issues/4')).toBe(
      'https://github.com/acme/rumo/issues/4',
    );
  });
});

describe('parsePr()', () => {
  it('[web-040] labels a bare GitHub URL and keeps it as the link', () => {
    expect(parsePr(' https://github.com/acme/rumo/pull/191 ')).toEqual({
      label: 'acme/rumo#191',
      url: 'https://github.com/acme/rumo/pull/191',
    });
  });

  it('[web-040] a reported title wins over the URL label', () => {
    expect(
      parsePr(JSON.stringify({ url: 'https://github.com/acme/rumo/pull/191', title: 'Fix it' })),
    ).toEqual({ label: 'Fix it', url: 'https://github.com/acme/rumo/pull/191' });
  });

  it('[web-040] labels a reported URL without a title', () => {
    expect(parsePr(JSON.stringify({ link: 'https://github.com/acme/rumo/pull/3' })).label).toBe(
      'acme/rumo#3',
    );
  });
});

describe('untilText()', () => {
  const now = new Date(2026, 11, 4, 9, 0).getTime();
  const at = (days: number, hours: number): number =>
    new Date(2026, 11, 4 + days, hours, 0).getTime();

  it('[web-053] gives only the time for today and prefixes tomorrow', () => {
    const today = untilText(at(0, 15), now);
    expect(today).toMatch(/\d/);
    expect(today).not.toMatch(/tomorrow/);
    expect(untilText(at(1, 15), now)).toBe(`tomorrow ${today}`);
  });

  it('[web-053] names the date further out and never prints a full timestamp', () => {
    const later = untilText(at(5, 15), now);
    expect(later).toContain(untilText(at(0, 15), now));
    expect(later).not.toMatch(/tomorrow/);
    expect(later).not.toMatch(/2026/);
  });
});
