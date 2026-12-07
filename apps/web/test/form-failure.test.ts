import { createClientTaskRoute } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { callRoute, UnreadableAnswerError } from '../src/auth/api.js';
import { failureText } from '../src/new-task/failure.js';
import { ApiError } from '../src/session/index.js';
import type { ServerClient } from '../src/transport/client.js';

const HINT = 'Check first.';

describe('an answer of the wrong shape', () => {
  it('[web-133] rejects with the fixed sentence and none of the validation detail', async () => {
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

  it('[web-133] rejects with the same fixed sentence when a 200 answer is not JSON', async () => {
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

describe('failureText', () => {
  it.each([
    [
      'the server sentence of an ApiError',
      new ApiError(409, 'conflict', 'Already there.'),
      'Already there.',
    ],
    [
      'the fixed sentence and the hint for an unreadable answer',
      new UnreadableAnswerError(),
      `The server's answer could not be read. ${HINT}`,
    ],
    [
      'a request that did not reach the server',
      new TypeError('Failed to fetch'),
      'Create task did not reach the server. Try again.',
    ],
    [
      'the message of any other error',
      new Error('The server is not available.'),
      'The server is not available.',
    ],
    [
      'a sentence naming the action for an error with no message',
      new Error(''),
      'Create task failed.',
    ],
    ['a sentence naming the action for a non-error value', 'boom', 'Create task failed.'],
  ])('[web-133] gives %s', (_name, cause, text) => {
    expect(failureText(cause, 'Create task', HINT)).toBe(text);
  });
});
