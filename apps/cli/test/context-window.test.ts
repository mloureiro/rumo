import { readFileSync, statSync, writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  contextWindowsFile,
  knownContextWindow,
  recordContextWindows,
} from '../src/worker/context-window.js';
import { reportedWindows, runModel } from '../src/worker/engines/claude/translate.js';
import { tmpDir } from './support/files.js';

const SEEN = new Date('2026-01-01T00:00:00.000Z');

function record(state: string, modelUsage: unknown, model: string | null = null): void {
  recordContextWindows(state, reportedWindows({ type: 'result', modelUsage }), model, SEEN);
}

describe('the context window of a model', () => {
  it('[cli-117] stores every model of a result and replaces only the one reported again', () => {
    const state = tmpDir();
    record(state, { big: { contextWindow: 1_000_000 }, small: { contextWindow: 200_000 } });
    record(state, { small: { contextWindow: 500_000 } });
    expect(knownContextWindow(state, 'big')).toBe(1_000_000);
    expect(knownContextWindow(state, 'small')).toBe(500_000);
    expect(knownContextWindow(state, 'other')).toBeNull();
    expect(knownContextWindow(state, 'constructor')).toBeNull();
    expect(statSync(contextWindowsFile(state)).mode & 0o777).toBe(0o600);
  });

  it.each([
    ['no modelUsage', undefined],
    ['an empty modelUsage', {}],
    ['a window of 0', { m: { contextWindow: 0 } }],
    ['a window of -1', { m: { contextWindow: -1 } }],
    ['a window that is text', { m: { contextWindow: '1000000' } }],
    ['no window', { m: {} }],
  ])('[cli-117] learns nothing from %s and keeps what it had', (_, modelUsage) => {
    const state = tmpDir();
    record(state, { m: { contextWindow: 1_000_000 } });
    const before = readFileSync(contextWindowsFile(state), 'utf8');
    record(state, modelUsage);
    expect(readFileSync(contextWindowsFile(state), 'utf8')).toBe(before);
  });

  it('[cli-117] reads a damaged file as nothing known and repairs it with the next record', () => {
    const state = tmpDir();
    writeFileSync(contextWindowsFile(state), '{"m":');
    expect(knownContextWindow(state, 'm')).toBeNull();
    record(state, { m: { contextWindow: 1_000_000 } });
    expect(knownContextWindow(state, 'm')).toBe(1_000_000);
  });

  it.each([
    ['the same name', 'model-a', 'model-a', 'model-a'],
    ['the extended init model', 'model-a[1M]', 'model-a', 'model-a[1M]'],
    ['another message model', 'model-a[1m]', 'model-b', 'model-b'],
    ['no message model', 'model-a', null, 'model-a'],
  ])('[cli-117] looks up %s', (_, init, message, expected) => {
    expect(runModel(init, message)).toBe(expected);
  });

  it('[cli-117] keeps the window of an extended run under its own name and does not answer it from the plain one', () => {
    const state = tmpDir();
    record(state, { m: { contextWindow: 1_000_000 } }, 'm[1m]');
    expect(knownContextWindow(state, 'm[1m]')).toBe(1_000_000);

    const plain = tmpDir();
    record(plain, { m: { contextWindow: 200_000 } });
    expect(knownContextWindow(plain, 'm[1m]')).toBeNull();
  });
});
