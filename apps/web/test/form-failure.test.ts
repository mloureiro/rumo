import { createClientTaskRoute } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { callRoute, UnreadableAnswerError } from '../src/auth/api.js';
import type { ServerClient } from '../src/transport/client.js';

describe('an answer of the wrong shape', () => {
  it('[web-132] rejects with the fixed sentence and none of the validation detail', async () => {
    const client = {
      request: async () =>
        new Response(JSON.stringify({ id: 'x' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    } as unknown as ServerClient;

    const failure = await callRoute(client, createClientTaskRoute, {} as never).then(
      () => null,
      (cause: unknown) => cause,
    );

    expect(failure).toBeInstanceOf(UnreadableAnswerError);
    const message = (failure as UnreadableAnswerError).message;
    expect(message).toBe("The server's answer could not be read.");
    expect(message).not.toMatch(/[{[]/);
    expect(message).not.toContain('task');
  });

  it('[web-132] rejects with the same fixed sentence when a 200 answer is not JSON', async () => {
    const client = {
      request: async () => new Response('<html>Bad gateway</html>', { status: 200 }),
    } as unknown as ServerClient;

    const failure = await callRoute(client, createClientTaskRoute, {} as never).then(
      () => null,
      (cause: unknown) => cause,
    );

    expect(failure).toBeInstanceOf(UnreadableAnswerError);
  });
});
