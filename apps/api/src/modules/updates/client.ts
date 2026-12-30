import { createConnection } from 'node:net';

import { uiUpdateState, type ErrorCode, type UiUpdateState } from '@rumo/contract';
import { z } from 'zod';

import { ApiError } from '../../errors.js';

export type AppCommand =
  | { command: 'status' | 'check' | 'cancel' | 'back' }
  | { command: 'start'; when: 'idle' | 'now' }
  | { command: 'auto'; on: boolean };

const APP_LIMIT_MS = 5000;
const MAX_ANSWER_BYTES = 1024 * 1024;

const appAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), state: uiUpdateState }),
  z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
]);

const PASSING = new Set(['busy', 'stopping']);

const REFUSALS = new Map<string, ErrorCode>([
  ['job-running', 'update-job-running'],
  ['nothing-newer', 'update-nothing-newer'],
  ['blocked', 'update-blocked'],
  ['too-late', 'update-too-late'],
  ['no-job', 'update-no-job'],
  ['cannot-go-back', 'update-cannot-go-back'],
  ['failed', 'update-failed'],
]);

const silent = (): ApiError =>
  new ApiError('unavailable', 'the server app does not answer: try again in a moment');

const readLine = (socketPath: string, line: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket = createConnection(socketPath);
    const chunks: Buffer[] = [];
    let size = 0;
    const fail = (): void => {
      clearTimeout(limit);
      socket.destroy();
      reject(silent());
    };
    const limit = setTimeout(fail, APP_LIMIT_MS);
    socket.on('connect', () => socket.write(line));
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > MAX_ANSWER_BYTES) return fail();
      if (!chunk.includes('\n')) return;
      clearTimeout(limit);
      socket.destroy();
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    socket.on('error', fail);
    socket.on('close', fail);
  });

const parsed = (text: string): z.output<typeof appAnswer> => {
  try {
    return appAnswer.parse(JSON.parse(text));
  } catch {
    throw new ApiError('unavailable', 'the answer of the server app cannot be read');
  }
};

export const askApp = async (socketPath: string, command: AppCommand): Promise<UiUpdateState> => {
  const answer = parsed(await readLine(socketPath, `${JSON.stringify(command)}\n`));
  if (answer.ok) return answer.state;
  const { code, message } = answer.error;
  // A server app from before the switch cannot read the request at all.
  if (command.command === 'auto' && code === 'invalid')
    throw new ApiError(
      'update-auto-unavailable',
      'automatic updates are not available on this server yet',
    );
  throw new ApiError(
    PASSING.has(code) ? 'unavailable' : (REFUSALS.get(code) ?? 'conflict'),
    message,
  );
};
