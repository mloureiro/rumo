import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createSocketServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CredentialStore } from '../src/auth/index.js';
import type { Env } from '../src/modules/index.js';
import {
  CLIENT_TOKEN,
  CONTRACT_HEADERS,
  JSON_HEADERS,
  MACHINE_TOKEN,
  boot,
  loginEnv,
  noLoginEnv,
  type TestBoard,
} from './helpers.js';

const STATE = {
  v: 1,
  installed: '0.0.4',
  latest: { server: '0.0.5', web: null },
  lastCheck: null,
  checking: false,
  job: null,
  result: null,
  auto: null,
  held: [],
  trust: 'checksum',
  blocked: null,
  canGoBack: null,
  goBackRefused: null,
};

const ROUTES = [
  { action: 'get', method: 'GET', body: undefined, sends: { command: 'status' } },
  { action: 'check', method: 'POST', body: {}, sends: { command: 'check' } },
  {
    action: 'start',
    method: 'POST',
    body: { when: 'now' },
    sends: { command: 'start', when: 'now' },
  },
  { action: 'cancel', method: 'POST', body: {}, sends: { command: 'cancel' } },
  { action: 'back', method: 'POST', body: {}, sends: { command: 'back' } },
  { action: 'auto', method: 'POST', body: { on: true }, sends: { command: 'auto', on: true } },
] as const;

type UpdateRoute = (typeof ROUTES)[number];

const owned = (owner: string): CredentialStore => ({
  findSession: async () => ({ owner, expired: false }),
  findMachine: async () => ({ owner: 'ines', machineId: 'machine-1' }),
});

describe('server updates', () => {
  let folder: string;
  let socketPath: string;
  let app: Server;
  let board: TestBoard | null = null;
  let asked: unknown[];
  let reply: ((client: Socket) => void) | null;
  const clients = new Set<Socket>();

  const answers =
    (body: unknown) =>
    (client: Socket): void => {
      client.end(`${JSON.stringify(body)}\n`);
    };

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'rumo-update-'));
    socketPath = join(folder, 'app.sock');
    asked = [];
    reply = answers({ ok: true, state: STATE });
    app = createSocketServer((client) => {
      clients.add(client);
      client.once('data', (line: Buffer) => {
        asked.push(JSON.parse(line.toString()));
        reply?.(client);
      });
    });
    await new Promise<void>((resolve) => app.listen(socketPath, resolve));
  });

  afterEach(async () => {
    await board?.app.close();
    board = null;
    for (const client of clients) client.destroy();
    clients.clear();
    await new Promise((resolve) => app.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });

  const served = (extra: Env = {}): Env => ({
    APP_SOCKET: socketPath,
    SERVER_OWNER: 'ines',
    ...extra,
  });

  const started = async (env: Env, credentials?: CredentialStore): Promise<TestBoard> => {
    board = await boot(env, credentials === undefined ? {} : { credentials });
    return board;
  };

  const call = (route: UpdateRoute, token?: string, body: unknown = route.body) =>
    board!.app.inject({
      method: route.method,
      url: `/api/client/update/${route.action}`,
      headers: {
        ...CONTRACT_HEADERS,
        ...(route.method === 'POST' ? JSON_HEADERS : {}),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      ...(body === undefined ? {} : { payload: body as object }),
    });

  const everyRoute = async (token: string | undefined, status: number): Promise<void> => {
    for (const route of ROUTES) {
      const response = await call(route, token);
      expect(response.statusCode, route.action).toBe(status);
    }
    expect(asked).toEqual([]);
  };

  const ownerIsServed = async (token: string | undefined): Promise<void> => {
    for (const route of ROUTES) {
      asked = [];
      const response = await call(route, token);
      expect(response.statusCode, route.action).toBe(200);
      expect(response.json()).toEqual(STATE);
      expect(asked).toEqual([route.sends]);
    }
  };

  it('[api-167] the owner reads the state and each route asks the server app its own command', async () => {
    await started(loginEnv(served()), owned('ines'));
    await ownerIsServed(CLIENT_TOKEN);
  });

  it('[api-167] another user gets 403 on every route and the server app is not asked', async () => {
    await started(loginEnv(served()), owned('grace'));
    await everyRoute(CLIENT_TOKEN, 403);
  });

  it('[api-167] a machine token gets 401 on every route', async () => {
    await started(loginEnv(served()), owned('ines'));
    await everyRoute(MACHINE_TOKEN, 401);
  });

  it('[api-167] a request with no session gets 401 on every route', async () => {
    await started(loginEnv(served()), owned('ines'));
    await everyRoute(undefined, 401);
  });

  it('[api-167] without login the configured user is served as the owner', async () => {
    await started(noLoginEnv(served({ NO_LOGIN_USER: 'ines' })));
    await ownerIsServed(undefined);
  });

  it.each([
    ['neither variable', {}],
    ['only APP_SOCKET', { APP_SOCKET: '/tmp/app.sock' }],
    ['only SERVER_OWNER', { SERVER_OWNER: 'owner' }],
  ])('[api-168] with %s the feature is not served and every route is 404', async (_, env) => {
    const { app: api } = await started(noLoginEnv(env));
    const version = await api.inject({ method: 'GET', url: '/api/version' });
    expect(version.json().features).not.toContain('server-update');
    await everyRoute(undefined, 404);
  });

  it('[api-168] with both variables the feature is served', async () => {
    const { app: api } = await started(noLoginEnv(served()));
    const version = await api.inject({ method: 'GET', url: '/api/version' });
    expect(version.json().features).toContain('server-update');
  });

  it('[api-169] a server app that does not answer gets 503 after 5 s and the API goes on', async () => {
    const { app: api } = await started(noLoginEnv(served({ SERVER_OWNER: 'owner' })));
    reply = null;
    const from = Date.now();
    const waiting = call(ROUTES[0]);
    const health = await api.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    const response = await waiting;
    expect(response.statusCode).toBe(503);
    expect(Date.now() - from).toBeGreaterThanOrEqual(4900);
    expect(Date.now() - from).toBeLessThan(10_000);
  }, 20_000);

  it('[api-184] a server app that does not know the switch answers as not having it', async () => {
    await started(noLoginEnv(served({ SERVER_OWNER: 'owner' })));
    reply = answers({ ok: false, error: { code: 'invalid', message: 'not a request' } });
    const auto = await call(ROUTES[5]);
    expect(auto.statusCode).toBe(409);
    expect(auto.json().error.code).toBe('update-auto-unavailable');
    const check = await call(ROUTES[1]);
    expect(check.json().error.code).toBe('conflict');
  });

  it.each([
    ['is not there', null, 'does not answer'],
    ['hangs up', (client: Socket) => client.end(), 'does not answer'],
    ['answers with no JSON', (client: Socket) => client.end('nonsense\n'), 'cannot be read'],
    ['answers with another shape', answers({ ok: true, state: null }), 'cannot be read'],
    [
      'answers more than 1 MiB',
      answers({ ok: true, state: { ...STATE, held: ['0'.repeat(1024 * 1024)] } }),
      'does not answer',
    ],
  ])('[api-169] a server app that %s gets 503', async (_, behaviour, message) => {
    await started(
      noLoginEnv(
        served({
          SERVER_OWNER: 'owner',
          ...(behaviour === null ? { APP_SOCKET: join(folder, 'none.sock') } : {}),
        }),
      ),
    );
    reply = behaviour;
    const response = await call(ROUTES[0]);
    expect(response.statusCode).toBe(503);
    expect(response.json().error.message).toContain(message);
    expect(response.json().error.message).not.toContain(folder);
  });

  it.each([
    ['job-running', 409, 'update-job-running'],
    ['nothing-newer', 409, 'update-nothing-newer'],
    ['blocked', 409, 'update-blocked'],
    ['too-late', 409, 'update-too-late'],
    ['no-job', 409, 'update-no-job'],
    ['cannot-go-back', 409, 'update-cannot-go-back'],
    ['failed', 409, 'update-failed'],
    ['busy', 503, 'unavailable'],
    ['stopping', 503, 'unavailable'],
    ['a-later-reason', 409, 'conflict'],
  ])('[api-170] the refusal %s answers %i %s with its text', async (refusal, status, code) => {
    await started(noLoginEnv(served({ SERVER_OWNER: 'owner' })));
    const message = `the app says ${refusal}`;
    reply = answers({ ok: false, error: { code: refusal, message }, state: STATE });
    const response = await call(ROUTES[2]);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error: { code, message } });
  });

  it('[api-171] a body with a version or an address is refused and nothing is asked', async () => {
    await started(noLoginEnv(served({ SERVER_OWNER: 'owner' })));
    for (const route of ROUTES.filter((candidate) => candidate.method === 'POST')) {
      for (const extra of [{ version: '9.9.9' }, { url: 'https://example.com' }]) {
        const response = await call(route, undefined, { ...route.body, ...extra });
        expect(response.statusCode, route.action).toBe(400);
      }
    }
    expect(asked).toEqual([]);
  });
});
