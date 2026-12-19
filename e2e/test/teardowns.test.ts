import { describe, expect, it } from 'vitest';

import { createTeardowns } from '../src/harness/teardowns.js';

describe('createTeardowns', () => {
  it('runs the teardowns last registered first and the stop after them', async () => {
    const order: string[] = [];
    const teardowns = createTeardowns();
    teardowns.register(async () => {
      order.push('first');
    });
    teardowns.register(async () => {
      order.push('second');
    });

    await teardowns.run(async () => {
      order.push('stop');
    });
    await teardowns.run(async () => {
      order.push('stop again');
    });

    expect(order).toEqual(['second', 'first', 'stop', 'stop again']);
  });

  it('keeps going past a failing teardown and then throws its error', async () => {
    const order: string[] = [];
    const teardowns = createTeardowns();
    teardowns.register(async () => {
      order.push('first');
    });
    teardowns.register(async () => {
      throw new Error('second failed');
    });

    await expect(
      teardowns.run(async () => {
        order.push('stop');
      }),
    ).rejects.toThrow('second failed');
    expect(order).toEqual(['first', 'stop']);
  });

  it('throws the error of the failing teardown that ran first', async () => {
    const teardowns = createTeardowns();
    teardowns.register(async () => {
      throw new Error('registered first');
    });
    teardowns.register(async () => {
      throw new Error('registered last');
    });

    await expect(teardowns.run(async () => {})).rejects.toThrow('registered last');
  });
});
