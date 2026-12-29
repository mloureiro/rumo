import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import { pollUntil } from '../src/steps/worker.js';

export interface AccessLine {
  readonly at: number;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly ms: number;
}

export interface Row {
  readonly name: string;
  readonly budget: number;
  readonly measured: number;
  readonly atLeast?: boolean;
  readonly detail?: string;
  readonly routes: readonly string[];
}

const ACCESS_LINE = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) ([A-Z]+) (\S+) (\d{3}) (\d+)ms$/;
const MARKER = '/soak-marker-';
const FREQUENT = 8;

function parseAccessLine(line: string): AccessLine | null {
  const match = ACCESS_LINE.exec(line);
  if (match === null) return null;
  const [, at = '', method = '', path = '', status, ms] = match;
  return { at: Date.parse(at), method, path, status: Number(status), ms: Number(ms) };
}

function logText(logPath: string): string {
  return [`${logPath}.1`, logPath]
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('');
}

export function readAccess(logPath: string, from: number, to: number): AccessLine[] {
  return logText(logPath)
    .split('\n')
    .map(parseAccessLine)
    .filter(
      (line): line is AccessLine =>
        line !== null && line.at >= from && line.at < to && !line.path.startsWith(MARKER),
    );
}

export function frequentRoutes(lines: readonly AccessLine[]): string[] {
  const counts = new Map<string, number>();
  for (const { method, path, status } of lines) {
    const route = `${method} ${path} ${status}`;
    counts.set(route, (counts.get(route) ?? 0) + 1);
  }
  return [...counts]
    .sort(([a, first], [b, second]) => second - first || a.localeCompare(b))
    .slice(0, FREQUENT)
    .map(([route, count]) => `${count}x ${route}`);
}

// The API writes a line when its answer ends, in that order: a marker on disk means the earlier answers are too.
export async function settleAccessLog(url: string, logPath: string): Promise<void> {
  const marker = `${MARKER}${randomUUID()}`;
  await (await fetch(`${url}${marker}`)).arrayBuffer();
  const written = (): boolean =>
    logText(logPath)
      .split('\n')
      .some((line) => parseAccessLine(line)?.path === marker);
  await pollUntil(written, {
    intervalMs: 20,
    what: 'the access log to catch up',
  });
}

// ps prints [[dd-]hh:]mm:ss on Linux and m:ss.ss on macOS.
export function parseCpuTime(text: string): number {
  const [clock = '', days] = text.trim().split('-').reverse();
  const seconds = clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return seconds + Number(days ?? 0) * 86_400;
}

export function cpuSeconds(pid: number): number {
  return parseCpuTime(execFileSync('ps', ['-o', 'time=', '-p', String(pid)], { encoding: 'utf8' }));
}

export function isOver({ budget, measured, atLeast }: Row): boolean {
  return atLeast === true ? !(measured >= budget) : !(measured <= budget);
}

export function formatTable(rows: readonly Row[]): string {
  const cells = [
    ['number', 'budget', 'measured', '', 'detail'],
    ...rows.map((row) => [
      row.name,
      `${row.atLeast === true ? '>=' : '<='} ${row.budget}`,
      String(row.measured),
      isOver(row) ? 'OVER' : 'ok',
      row.detail ?? '',
    ]),
  ];
  const widths = cells[0]!.map((_, column) => Math.max(...cells.map((row) => row[column]!.length)));
  return cells
    .map((row) => row.map((cell, column) => cell.padEnd(widths[column]!)).join('  '))
    .map((line) => line.trimEnd())
    .join('\n');
}

export function describeFailures(rows: readonly Row[]): string {
  return rows
    .filter(isOver)
    .map((row) =>
      [
        `${row.name}: budget ${row.atLeast === true ? '>=' : '<='} ${row.budget}, measured ${row.measured}`,
        ...row.routes.map((route) => `  ${route}`),
      ].join('\n'),
    )
    .join('\n');
}
