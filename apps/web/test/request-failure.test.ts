import { describe, expect, it } from 'vitest';

import { UnreadableAnswerError } from '../src/auth/api.js';
import {
  failureKindOf,
  failureSentence,
  type FailureKind,
} from '../src/components/request-failure.js';
import { ApiError } from '../src/session/index.js';
import { MissingFeatureError, ServerUnavailable } from '../src/transport/client.js';

const api = (status: number, code: string | null = 'x'): ApiError =>
  new ApiError(status, code, 'a phrase meant for logs');

const LEAD = 'The project could not be created.';

const CASES: readonly (readonly [string, unknown, FailureKind, string])[] = [
  [
    'a fetch failure',
    new TypeError('Failed to fetch'),
    'connection',
    'The connection to the server was lost.',
  ],
  ['a 500', api(500, 'internal'), 'server', 'The server could not finish the request.'],
  ['a 502', api(502, null), 'server', 'The server could not finish the request.'],
  ['a 504', api(504, null), 'slow', 'The server took too long to answer.'],
  ['a 408', api(408), 'slow', 'The server took too long to answer.'],
  ['a 429', api(429), 'busy', 'The server is handling too many requests.'],
  ['a 401', api(401, 'key-unknown'), 'signed-out', 'Your sign-in on this server has ended.'],
  ['a 412', api(412), 'outdated', 'This server needs a newer version of this app.'],
  ['a 422', api(422), 'outdated', 'This server needs a newer version of this app.'],
  [
    'a 403 origin-refused',
    api(403, 'origin-refused'),
    'origin',
    'This server does not accept requests from this address.',
  ],
  ['a 403', api(403, 'forbidden'), 'forbidden', 'The server does not allow it.'],
  ['a 404', api(404, 'not-found'), 'missing', 'It no longer exists on this server.'],
  ['a 409', api(409, 'conflict'), 'conflict', 'The server refused it in its current state.'],
  ['a 400', api(400, 'bad-request'), 'refused', 'The server refused the request.'],
  ['a 413', api(413, 'payload-too-large'), 'refused', 'The server refused the request.'],
  [
    'a missing feature',
    new MissingFeatureError('/api/x', 'board-export'),
    'not-offered',
    'This server does not offer it.',
  ],
  [
    'a not-enabled refusal',
    api(403, 'not-enabled'),
    'not-offered',
    'This server does not offer it.',
  ],
  ['no server', new ServerUnavailable(), 'unavailable', 'The server is not available.'],
  ['a plain error', new Error('boom'), 'unexpected', 'An unexpected error stopped it.'],
  ['a thrown string', 'boom', 'unexpected', 'An unexpected error stopped it.'],
];

describe('failureKindOf and failureSentence', () => {
  it.each(CASES)(
    '[web-310] %s is its kind and reads the lead then the reason',
    (_name, cause, kind, reason) => {
      expect(failureKindOf(cause)).toBe(kind);
      expect(failureSentence(LEAD, cause)).toBe(`${LEAD} ${reason}`);
    },
  );

  it.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'])(
    '[web-310] a TypeError saying "%s" is a lost connection',
    (message) => {
      expect(failureKindOf(new TypeError(message))).toBe('connection');
      expect(failureSentence(LEAD, new TypeError(message))).toBe(
        `${LEAD} The connection to the server was lost.`,
      );
    },
  );

  it('[web-310] never carries the cause message or a status code', () => {
    expect(failureSentence(LEAD, api(500, 'internal'))).not.toMatch(/phrase meant for logs|500/);
  });

  it('[web-310] an unreadable answer drops the lead and says the change may have happened', () => {
    const sentence = failureSentence(LEAD, new UnreadableAnswerError());
    expect(failureKindOf(new UnreadableAnswerError())).toBe('unreadable');
    expect(sentence).toBe(
      "The server's answer could not be read. It may have worked: reload the page to check.",
    );
  });

  it("[web-310] a place's own second sentence replaces the default for an unreadable answer", () => {
    expect(
      failureSentence(LEAD, new UnreadableAnswerError(), {
        unreadable: 'The project may have been created: check the list.',
      }),
    ).toBe(
      "The server's answer could not be read. The project may have been created: check the list.",
    );
  });

  it("[web-310] a place's own reason wins for its kind and leaves the other kinds alone", () => {
    const own = { conflict: 'It is running: wait until it reports back.' };
    expect(failureSentence(LEAD, api(409, 'conflict'), own)).toBe(
      `${LEAD} It is running: wait until it reports back.`,
    );
    expect(failureSentence(LEAD, api(404), own)).toBe(
      `${LEAD} It no longer exists on this server.`,
    );
  });
});
