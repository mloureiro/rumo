import { describe, expect, it } from 'vitest';

import { UnreadableAnswerError } from '../src/auth/api.js';
import {
  failureOf,
  notStartedSentence,
  stoppedSentence,
  type FailureKind,
  type FailureNext,
} from '../src/keys/import-failure.js';
import { ApiError } from '../src/session/index.js';
import { MissingFeatureError } from '../src/transport/client.js';

const api = (status: number, code: string | null = 'x'): ApiError =>
  new ApiError(status, code, 'a phrase for logs');

const CASES: readonly (readonly [string, unknown, FailureKind, FailureNext])[] = [
  ['a fetch failure in Chromium', new TypeError('Failed to fetch'), 'connection', 'again'],
  ['a fetch failure in WebKit', new TypeError('Load failed'), 'connection', 'again'],
  ['a 500', api(500, 'internal'), 'server', 'again'],
  ['a 502', api(502, null), 'server', 'again'],
  ['a 503', api(503, 'unavailable'), 'server', 'again'],
  ['a 504', api(504, null), 'slow', 'again'],
  ['a 408', api(408), 'slow', 'again'],
  ['a 429', api(429), 'busy', 'again'],
  ['a 401', api(401, 'key-unknown'), 'signed-out', 'sign-in'],
  ['a 403 forbidden', api(403, 'forbidden'), 'other-key', 'none'],
  ['a 403 origin-refused', api(403, 'origin-refused'), 'origin', 'none'],
  ['a 413', api(413, 'payload-too-large'), 'too-large', 'none'],
  ['a 400', api(400, 'bad-request'), 'malformed', 'none'],
  ['a 422', api(422), 'malformed', 'none'],
  ['a 412', api(412), 'outdated', 'update'],
  ['a 404', api(404, 'not-found'), 'not-offered', 'none'],
  ['another 4xx', api(409, 'conflict'), 'refused', 'none'],
  ['a 403 with another code', api(403, 'something-else'), 'refused', 'none'],
  ['an unreadable answer', new UnreadableAnswerError(), 'unreadable', 'again'],
  ['a missing feature', new MissingFeatureError('/api/x', 'board-export'), 'not-offered', 'none'],
  ['a plain error', new Error('boom'), 'unexpected', 'again'],
  ['a thrown string', 'boom', 'unexpected', 'again'],
];

describe('import failure kinds', () => {
  it.each(CASES)('[web-075] %s is told apart by its cause', (_name, cause, kind, next) => {
    const failure = failureOf(cause);
    expect(failure.kind).toBe(kind);
    expect(failure.next).toBe(next);
  });

  it('[web-075] no reason quotes the server, the browser or a status', () => {
    for (const [, cause] of CASES) {
      const { reason } = failureOf(cause);
      expect(reason).toMatch(/^[A-Z].*\.$/);
      expect(reason).not.toMatch(/a phrase for logs|Failed to fetch|Load failed|boom|\d{3}/);
    }
  });

  it('[web-075] a stopped sentence keeps the imported rows and ends by what a retry can do', () => {
    expect(stoppedSentence(failureOf(api(500, 'internal')))).toBe(
      'The import stopped before it finished. The server could not finish the request. The rows already imported are kept. Import the same file again to add the rest.',
    );
    expect(stoppedSentence(failureOf(api(403, 'forbidden')))).toBe(
      'The import stopped before it finished. This server holds another encryption key for your account. The rows already imported are kept. Importing the same file again stops at the same place.',
    );
    expect(stoppedSentence(failureOf(api(401)))).toMatch(
      /Sign in again, then import the same file to add the rest\.$/,
    );
    expect(stoppedSentence(failureOf(api(412)))).toMatch(
      /Update this app, then import the same file to add the rest\.$/,
    );
  });

  it('[web-075] a not-started sentence says nothing was imported', () => {
    expect(notStartedSentence(failureOf(new TypeError('Failed to fetch')))).toBe(
      'The import could not start. The connection to the server was lost. Nothing was imported. Import the file again.',
    );
    expect(notStartedSentence(failureOf(api(401)))).toMatch(
      /Nothing was imported\. Sign in again, then import the file\.$/,
    );
    expect(notStartedSentence(failureOf(api(412)))).toMatch(
      /Nothing was imported\. Update this app, then import the file\.$/,
    );
    expect(notStartedSentence(failureOf(api(404)))).toMatch(
      /Nothing was imported\. Importing the file again stops at the same place\.$/,
    );
  });
});
