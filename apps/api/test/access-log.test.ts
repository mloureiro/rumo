import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { systemClock } from '../src/clock.js';
import type { ServerContext } from '../src/context.js';
import { HANDLER_SETS } from '../src/handlers/index.js';
import type { HandlerSet } from '../src/http/handler.js';
import { createLoad } from '../src/modules/access-log/load.js';
import { registerAccessLog } from '../src/modules/access-log/register.js';
import { openRotatingFile } from '../src/modules/access-log/rotating-file.js';
import { boot, CONTRACT_HEADERS, JSON_HEADERS, noLoginEnv, testHandlers } from './helpers.js';

const TIME = String.raw`\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z`;
const line = (method: string, path: string, status: number): RegExp =>
  new RegExp(`^${TIME} ${method} ${path} ${status} \\d+ms$`);

const folders: string[] = [];
const apps: FastifyInstance[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const app of apps.splice(0)) await app.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const logFile = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'board-access-'));
  folders.push(folder);
  return join(folder, 'access.log');
};

const lines = (file: string): string[] =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];

const captureStderr = (): string[] => {
  const written: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    written.push(String(chunk));
    return true;
  });
  return written;
};

const listen = async (app: FastifyInstance): Promise<string> => {
  apps.push(app);
  return app.listen({ host: '127.0.0.1', port: 0 });
};

const gate = () => {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
};

describe('access line', () => {
  it('[api-112] a client that gives up after sending its body gets one line with status 499', async () => {
    const file = logFile();
    const reached = gate();
    const release = gate();
    const ended = gate();
    const slowLogout: HandlerSet = () => ({
      'auth.logout': async () => {
        reached.open();
        await release.opened;
        ended.open();
        return {};
      },
    });
    const { app } = await boot(noLoginEnv({ ACCESS_LOG: file }), {
      handlerSets: [...HANDLER_SETS, testHandlers, slowLogout],
    });
    const url = await listen(app);
    const call = request(`${url}/api/auth/logout`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, ...CONTRACT_HEADERS },
    });
    call.on('error', () => undefined);
    call.end('{}');
    await reached.opened;
    call.destroy();
    await vi.waitFor(() => expect(lines(file)).toHaveLength(1));
    release.open();
    await ended.opened;
    await app.inject({ url: '/healthz' });
    await vi.waitFor(() =>
      expect(lines(file)).toEqual([
        expect.stringMatching(line('POST', '/api/auth/logout', 499)),
        expect.stringMatching(line('GET', '/healthz', 200)),
      ]),
    );
  });

  it('[api-112] an event stream gets one line when it closes and none while it is open', async () => {
    const file = logFile();
    const { app } = await boot(noLoginEnv({ ACCESS_LOG: file }));
    const url = await listen(app);
    const abort = new AbortController();
    const stream = await fetch(`${url}/api/client/events`, {
      headers: CONTRACT_HEADERS,
      signal: abort.signal,
    });
    expect(stream.status).toBe(200);
    await app.inject({ url: '/healthz' });
    await vi.waitFor(() => expect(lines(file)).toHaveLength(1));
    expect(app.load.read().perMinute).toBe(1);
    abort.abort();
    await vi.waitFor(() =>
      expect(lines(file)).toEqual([
        expect.stringMatching(line('GET', '/healthz', 200)),
        expect.stringMatching(line('GET', '/api/client/events', 200)),
      ]),
    );
    expect(app.load.read().perMinute).toBe(1);
  });
});

describe('slow request warning', () => {
  const serve = async (accessLog: string | null): Promise<string> => {
    const app = Fastify();
    const context = { config: { accessLog }, clock: systemClock } as unknown as ServerContext;
    await registerAccessLog(app, context, { slowMs: 500 });
    const wait = () => new Promise((resolve) => setTimeout(resolve, 550));
    app.get('/slow', async () => {
      await wait();
      return {};
    });
    app.get('/quick', async () => ({}));
    app.get(
      '/stream',
      { config: { route: { stream: true } as never } },
      async (_request, reply) => {
        await wait();
        return reply.send({});
      },
    );
    return listen(app);
  };

  it.each([
    ['with ACCESS_LOG', true],
    ['without ACCESS_LOG', false],
  ])(
    '[api-157] %s warns once for a slow request, without its query, never for a stream',
    async (_name, logged) => {
      const file = logFile();
      const url = await serve(logged ? file : null);
      const stderr = captureStderr();
      await (await fetch(`${url}/quick`)).text();
      await (await fetch(`${url}/stream`)).text();
      await (await fetch(`${url}/slow?token=secret`)).text();
      await vi.waitFor(() => {
        expect(stderr).not.toHaveLength(0);
        expect(lines(file)).toHaveLength(logged ? 3 : 0);
      });
      expect(stderr).toEqual([
        expect.stringMatching(new RegExp(`^${TIME} WARN slow request GET /slow 200 \\d+ms\\n$`)),
      ]);
      expect(lines(file).join()).not.toContain('secret');
    },
  );
});

describe('rotating access log', () => {
  const numbered = (from: number, to: number): string[] =>
    Array.from(
      { length: to - from },
      (_, index) => `line ${String(from + index).padStart(3, '0')}`,
    );

  it('[api-156] a burst past the limit loses no line and keeps the order', async () => {
    const file = logFile();
    const log = await openRotatingFile(file, 100);
    for (const text of numbered(0, 15)) log.write(`${text}\n`);
    await log.close();
    expect(lines(`${file}.1`)).toEqual(numbered(0, 11));
    expect(lines(file)).toEqual(numbered(11, 15));
  });

  it('[api-156] a file that is already full rotates at the first line', async () => {
    const file = logFile();
    writeFileSync(file, `${'x'.repeat(100)}\n`);
    const log = await openRotatingFile(file, 100);
    log.write('next\n');
    await log.close();
    expect(lines(`${file}.1`)).toEqual(['x'.repeat(100)]);
    expect(lines(file)).toEqual(['next']);
  });

  it('[api-156] what is not a regular file is never renamed', async () => {
    const log = await openRotatingFile('/dev/null', 1);
    log.write('one\n');
    log.write('two\n');
    await log.close();
    expect(existsSync('/dev/null.1')).toBe(false);
  });

  it('[api-156] a failed rename is reported once and the same file keeps every line', async () => {
    const file = logFile();
    mkdirSync(join(`${file}.1`, 'taken'), { recursive: true });
    const stderr = captureStderr();
    const log = await openRotatingFile(file, 20);
    for (const text of numbered(0, 10)) log.write(`${text}\n`);
    await log.close();
    expect(lines(file)).toEqual(numbered(0, 10));
    expect(stderr).toEqual([expect.stringContaining(`access log ${file}`)]);
  });
});

describe('load', () => {
  it('[api-158] counts the requests of the last 60 seconds and keeps the last duration', () => {
    let now = 1_000_000;
    const load = createLoad(() => now);
    expect(load.read()).toEqual({ perMinute: 0, lastAnswerMs: null });
    load.add(5);
    now += 30_000;
    load.add(7);
    load.add(9);
    now += 29_000;
    expect(load.read()).toEqual({ perMinute: 3, lastAnswerMs: 9 });
    now += 1_000;
    expect(load.read()).toEqual({ perMinute: 2, lastAnswerMs: 9 });
    load.add(1);
    now += 60_000;
    expect(load.read()).toEqual({ perMinute: 0, lastAnswerMs: 1 });
  });
});
