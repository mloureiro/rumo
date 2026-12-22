import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';

import { describe, expect, it, vi } from 'vitest';

import { keepAwake } from '../src/worker/awake.js';

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & { unref: () => void; kill: () => boolean };
  child.unref = vi.fn();
  child.kill = vi.fn(() => true);
  return child;
}

describe('keepAwake', () => {
  it('[cli-110] on macOS holds off idle sleep for the worker pid with a detached, unreferenced caffeinate', () => {
    const child = fakeChild();
    const start = vi.fn(() => child as unknown as ChildProcess);
    keepAwake('darwin', 4321, start);
    expect(start).toHaveBeenCalledExactlyOnceWith('/usr/bin/caffeinate', ['-i', '-w', '4321'], {
      stdio: 'ignore',
      detached: true,
    });
    expect(child.unref).toHaveBeenCalledOnce();
  });

  it('[cli-110] on Linux nothing is started and the stop is harmless', () => {
    const start = vi.fn();
    const stop = keepAwake('linux', 4321, start);
    expect(() => stop()).not.toThrow();
    expect(start).not.toHaveBeenCalled();
  });

  it('[cli-110] a caffeinate that cannot start is reported once and never throws', () => {
    const child = fakeChild();
    const onError = vi.fn();
    keepAwake('darwin', 1, () => child as unknown as ChildProcess, onError);
    child.emit('error', new Error('spawn ENOENT'));
    expect(onError).toHaveBeenCalledExactlyOnceWith('spawn ENOENT');

    const thrown = vi.fn();
    const stop = keepAwake(
      'darwin',
      1,
      () => {
        throw new Error('EACCES');
      },
      thrown,
    );
    expect(thrown).toHaveBeenCalledExactlyOnceWith('EACCES');
    expect(() => stop()).not.toThrow();
  });

  it('[cli-110] the stop kills caffeinate and a second stop does not throw', () => {
    const child = fakeChild();
    const stop = keepAwake('darwin', 1, () => child as unknown as ChildProcess);
    stop();
    stop();
    expect(child.kill).toHaveBeenCalled();
  });
});
