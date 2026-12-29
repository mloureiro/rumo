import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  describeFailures,
  frequentRoutes,
  parseCpuTime,
  readAccess,
  type AccessLine,
} from '../soak/measure.ts';

const directory = mkdtempSync(path.join(os.tmpdir(), 'soak-measure-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const at = (second: number): number => Date.UTC(2026, 11, 29, 11, 20, second);
const line = (second: number, rest: string): string =>
  `${new Date(at(second)).toISOString()} ${rest}`;

const access = (method: string, route: string): AccessLine => ({
  at: 0,
  method,
  path: route,
  status: 200,
  ms: 1,
});

describe('the soak run measures', () => {
  it('[repo-022] reads the lines of a window across a rotation, without its own markers', () => {
    const log = path.join(directory, 'access.log');
    writeFileSync(
      `${log}.1`,
      `${line(1, 'GET /before 200 1ms')}\n${line(2, 'GET /first 200 1ms')}\n`,
    );
    writeFileSync(
      log,
      [
        line(3, 'GET /soak-marker-x 200 1ms'),
        line(4, 'POST /second 499 12ms'),
        line(5, 'GET /after 200 1ms'),
        '',
      ].join('\n'),
    );
    expect(readAccess(log, at(2), at(5))).toEqual([
      { at: at(2), method: 'GET', path: '/first', status: 200, ms: 1 },
      { at: at(4), method: 'POST', path: '/second', status: 499, ms: 12 },
    ]);
  });

  it('[repo-022] names the most frequent routes first', () => {
    const lines = [access('GET', '/a'), access('GET', '/b'), access('GET', '/b')];
    expect(frequentRoutes(lines)).toEqual(['2x GET /b 200', '1x GET /a 200']);
  });

  it('[repo-022] a failure names the number, budget, value and routes of what is over', () => {
    const report = describeFailures([
      { name: 'requests', budget: 60, measured: 61, routes: ['61x GET /a 200'] },
      { name: 'card moves', budget: 2000, measured: 2000, routes: [] },
      { name: 'dialog stays', budget: 45000, measured: 20600, atLeast: true, routes: [] },
      { name: 'unread', budget: 60, measured: Number.NaN, routes: [] },
    ]);
    expect(report).toBe(
      'requests: budget <= 60, measured 61\n  61x GET /a 200\ndialog stays: budget >= 45000, measured 20600\nunread: budget <= 60, measured NaN',
    );
  });

  it.each([
    ['0:05.23', 5.23],
    ['00:01:05', 65],
    ['1-02:00:00', 93_600],
  ])('[repo-022] reads the CPU time ps prints as %s', (text, seconds) => {
    expect(parseCpuTime(text)).toBeCloseTo(seconds);
  });
});
