import { setPriorityClientTaskRoute } from '@rumo/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { callRoute, READ_TIMEOUT_MS } from '../src/auth/api.js';
import type { ServerClient } from '../src/transport/client.js';
import { NoAnswerError, withDeadline } from '../src/transport/deadline.js';

const MS = 1_000;

const ignoringItsSignal = () => {
  const given: AbortSignal[] = [];
  const work = (signal: AbortSignal): Promise<never> => {
    given.push(signal);
    return new Promise<never>(() => undefined);
  };
  return { given, work };
};

const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => null,
    (error: unknown) => error,
  );

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a read with a time limit', () => {
  it('[web-626] ends at the deadline even when the work ignores its signal', async () => {
    const { given, work } = ignoringItsSignal();
    const failure = failureOf(withDeadline(MS, undefined, work));
    await vi.advanceTimersByTimeAsync(MS - 1);
    expect(given[0]?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);

    expect(await failure).toBeInstanceOf(NoAnswerError);
    expect(given[0]?.aborted).toBe(true);
  });

  it('[web-626] leaves no timer behind after an answer', async () => {
    await expect(withDeadline(MS, undefined, async () => 'cards')).resolves.toBe('cards');

    expect(vi.getTimerCount()).toBe(0);
  });

  it("[web-620] ends with the caller's reason when the caller aborts first", async () => {
    const { given, work } = ignoringItsSignal();
    const caller = new AbortController();
    const reason = new Error('left the screen');
    const failure = failureOf(withDeadline(MS, caller.signal, work));

    caller.abort(reason);

    expect(await failure).toBe(reason);
    expect(given[0]?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('[web-620] does not start the work for a caller that aborted already', async () => {
    const { given, work } = ignoringItsSignal();
    const reason = new Error('left the screen');

    const failure = failureOf(withDeadline(MS, AbortSignal.abort(reason), work));

    expect(await failure).toBe(reason);
    expect(given).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('[web-626] puts no time limit on a write', async () => {
    const client = {
      request: () => new Promise<never>(() => undefined),
    } as unknown as ServerClient;
    let ended = false;
    const write = callRoute(client, setPriorityClientTaskRoute, { id: 't1', priority: 'high' });
    void write.finally(() => (ended = true));

    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 3);

    expect(ended).toBe(false);
  });
});
