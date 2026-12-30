import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DATA_HEADERS } from '@rumo/contract';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCli } from '../src/cli.js';
import { fixedClock } from '../src/clock.js';
import {
  createHoldGate,
  startControlSocket,
  type ControlTarget,
} from '../src/modules/control/index.js';
import type { Env } from '../src/modules/index.js';
import { openDatabase, type Database } from '../src/modules/database/index.js';
import { createWorkerReport } from '../src/modules/machine/index.js';
import { startServer, type StartOptions, type Started } from '../src/start.js';
import { CONTRACT_HEADERS, JSON_HEADERS } from './helpers.js';
import { call, issue, listen, OWNER, startBoard } from './machine-support.js';
import { newSigner } from './signing.js';

const PAIR_CODE_SHAPE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;

interface Running {
  started: Started;
  env: Env;
  socket: string;
}

const running: { started: Started; dir: string }[] = [];
const blockedWrites: (() => void)[] = [];

const boot = async (extra: Env = {}, options: StartOptions = {}): Promise<Running> => {
  const dir = mkdtempSync(join(tmpdir(), 'ab-ctl-'));
  const socket = join(dir, 'c.sock');
  const env: Env = {
    NO_LOGIN_USER: 'owner',
    DATABASE_URL: `pglite://${join(dir, 'db')}`,
    PORT: '0',
    REQUEST_SIGNATURE: 'on',
    CONTROL_SOCKET: socket,
    ...extra,
  };
  const started = await startServer(env, { write: () => undefined, ...options });
  running.push({ started, dir });
  return { started, env, socket };
};

afterEach(async () => {
  for (const release of blockedWrites.splice(0)) release();
  for (const { started, dir } of running.splice(0)) {
    await started.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const control = (
  socketPath: string,
  command: string,
  method = 'POST',
  body?: string,
): Promise<{ status: number; body: Record<string, unknown> }> =>
  new Promise((resolve, reject) => {
    const call = request({ socketPath, path: `/${command}`, method }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({
          status: response.statusCode ?? 0,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
        }),
      );
    });
    call.on('error', reject);
    call.end(body);
  });

const signal = () => {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
};

const bootWithSlowWrite = async () => {
  const reached = signal();
  const release = signal();
  blockedWrites.push(release.open);
  let armed = false;
  const board = await boot(
    { REQUEST_SIGNATURE: 'off' },
    {
      openDatabase: async (config) => {
        const database = await openDatabase(config);
        const withOwner: Database['withOwner'] = async (...args) => {
          if (armed) {
            armed = false;
            reached.open();
            await release.opened;
          }
          return database.withOwner(...args);
        };
        return { ...database, withOwner };
      },
    },
  );
  const post = () => {
    armed = true;
    const client = request(`${board.started.url}/api/client/machines/issue`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, ...CONTRACT_HEADERS },
    });
    const answered = new Promise<number | undefined>((resolve) => {
      client.on('response', (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      client.on('error', () => resolve(undefined));
    });
    client.end(JSON.stringify({ name: 'mac' }));
    return { client, answered };
  };
  return { ...board, reached: reached.opened, release: release.open, post };
};

const captured = async (
  work: () => Promise<number>,
): Promise<{ code: number; out: string; err: string }> => {
  let out = '';
  let err = '';
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    err += String(chunk);
    return true;
  });
  try {
    return { code: await work(), out, err };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
};

describe('control channel', () => {
  it('[api-111] the socket is created with mode 600 and removed on close', async () => {
    const { socket, started } = await boot();
    expect(statSync(socket).mode & 0o777).toBe(0o600);
    await started.close();
    expect(existsSync(socket)).toBe(false);
  });

  it('[api-111] refuses to start over a file at CONTROL_SOCKET that is not a socket and leaves it in place', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-ctl-'));
    const socket = join(dir, 'c.sock');
    writeFileSync(socket, 'keep me');
    try {
      await expect(
        startServer(
          {
            NO_LOGIN_USER: 'owner',
            DATABASE_URL: `pglite://${join(dir, 'db')}`,
            PORT: '0',
            REQUEST_SIGNATURE: 'on',
            CONTROL_SOCKET: socket,
          },
          { write: () => undefined },
        ),
      ).rejects.toThrow(/not a socket/);
      expect(readFileSync(socket, 'utf8')).toBe('keep me');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[api-111] status answers running, then held while held', async () => {
    const { socket } = await boot();
    expect((await control(socket, 'status')).body).toMatchObject({ ok: true, state: 'running' });
    await control(socket, 'hold');
    expect((await control(socket, 'status')).body).toMatchObject({ state: 'held' });
    await control(socket, 'resume');
    expect((await control(socket, 'status')).body).toMatchObject({ state: 'running' });
  });

  it('[api-158] status answers the requests of the last minute and the last duration', async () => {
    const { socket, started } = await boot();
    const requests = async () => (await control(socket, 'status')).body.requests;
    expect(await requests()).toEqual({ perMinute: 0, lastAnswerMs: null });
    await (await fetch(`${started.url}/healthz`)).text();
    await vi.waitFor(async () =>
      expect(await requests()).toEqual({ perMinute: 1, lastAnswerMs: expect.any(Number) }),
    );
  });

  it('[api-111] a held API answers 503 with the data headers except on /healthz and serves again after resume', async () => {
    const { socket, started } = await boot();
    const version = `${started.url}/api/version`;
    expect((await fetch(version)).status).toBe(200);

    expect((await control(socket, 'hold')).body).toEqual({ ok: true });
    const held = await fetch(version);
    expect(held.status).toBe(503);
    for (const [name, value] of Object.entries(DATA_HEADERS))
      expect(held.headers.get(name), name).toBe(value);
    expect((await fetch(`${started.url}/healthz`)).status).toBe(200);
    expect((await control(socket, 'hold')).body).toEqual({ ok: true });

    expect((await control(socket, 'resume')).body).toEqual({ ok: true });
    expect((await fetch(version)).status).toBe(200);
  });

  it('[api-111] hold closes the database and resume reopens it with its data', async () => {
    const { socket, started } = await boot();
    const signer = await newSigner();
    const code = (await control(socket, 'pair-code')).body.code as string;
    const pairWith = (publicKey: string) =>
      fetch(`${started.url}/api/pair`, {
        method: 'POST',
        headers: { ...JSON_HEADERS, ...CONTRACT_HEADERS },
        body: JSON.stringify({ code, publicKey, label: 'device' }),
      });
    expect((await pairWith(signer.publicKey)).status).toBe(200);

    await control(socket, 'hold');
    expect((await control(socket, 'pair-code')).status).toBe(503);
    await control(socket, 'resume');
    const headers = await signer.headers('GET', '/api/client/me');
    const answer = await fetch(`${started.url}/api/client/me`, {
      headers: { ...CONTRACT_HEADERS, ...headers },
    });
    expect(answer.status).toBe(200);
  });

  it('[api-111] an unknown command is 404 and a wrong method is 405', async () => {
    const { socket } = await boot();
    expect((await control(socket, 'nope')).status).toBe(404);
    expect((await control(socket, 'status', 'GET')).status).toBe(405);
  });

  it('[api-111] hold waits for the in-flight requests', async () => {
    const gate = createHoldGate();
    gate.enter();
    let drained = false;
    const holding = gate.hold().then(() => {
      drained = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(gate.isHeld()).toBe(true);
    expect(drained).toBe(false);
    gate.leave();
    await holding;
    expect(drained).toBe(true);
    gate.release();
    expect(gate.isHeld()).toBe(false);
  });

  it('[api-111] hold answers after a client left a POST whose body was read, and keeps what it wrote', async () => {
    const { socket, started, reached, release, post } = await bootWithSlowWrite();
    const { client } = post();
    await reached;
    client.destroy();
    await vi.waitFor(async () =>
      expect((await control(socket, 'status')).body.requests).toMatchObject({ perMinute: 1 }),
    );
    release();
    expect((await control(socket, 'hold')).body).toEqual({ ok: true });
    await control(socket, 'resume');
    const listed = await fetch(`${started.url}/api/client/machines/list`, {
      headers: CONTRACT_HEADERS,
    });
    expect(await listed.json()).toMatchObject({ machines: [{ name: 'mac' }] });
  });

  it('[api-111] hold waits for a POST whose client is still there', async () => {
    const { socket, reached, release, post } = await bootWithSlowWrite();
    const { answered } = post();
    await reached;
    let drained = false;
    const holding = control(socket, 'hold').then((answer) => {
      drained = true;
      return answer.body;
    });
    await vi.waitFor(async () =>
      expect((await control(socket, 'status')).body).toMatchObject({ state: 'held' }),
    );
    expect(drained).toBe(false);
    release();
    expect(await answered).toBe(200);
    expect(await holding).toEqual({ ok: true });
  });

  const stop = { reason: 'keychain', since: '2026-12-29T12:48:02.000Z' } as const;
  const report = (socket: string, body: unknown) =>
    control(socket, 'worker', 'POST', typeof body === 'string' ? body : JSON.stringify(body));

  it('[api-177] the control socket takes a worker report that the list then shows, and no network route takes one', async () => {
    const { socket, started } = await boot({ REQUEST_SIGNATURE: 'off' });
    const headers = { ...JSON_HEADERS, ...CONTRACT_HEADERS };
    const issued = await fetch(`${started.url}/api/client/machines/issue`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'mac' }),
    });
    expect(issued.status).toBe(200);
    const body = { owner: 'owner', machine: 'mac', stopped: stop };

    const posted = await fetch(`${started.url}/worker`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    expect(posted.status).toBe(404);
    expect(await report(socket, body)).toEqual({ status: 200, body: { ok: true } });

    const listed = await fetch(`${started.url}/api/client/machines/list?withStoppedWorkers=true`, {
      headers,
    });
    expect(await listed.json()).toMatchObject({ stoppedWorkers: [{ name: 'mac', ...stop }] });
  });

  it('[api-177] refuses a report over 4 KB or of another shape, takes one while held, and lets the other commands take any body', async () => {
    const { socket } = await boot();
    const good = { owner: 'owner', machine: 'mac', stopped: stop };
    for (const body of [
      JSON.stringify(good) + ' '.repeat(4096),
      { ...good, stopped: { ...stop, reason: 'asleep' } },
      { ...good, stopped: { ...stop, detail: 'exit 1' } },
      { owner: 'owner', machine: 'mac' },
      'not json',
      '',
    ])
      expect((await report(socket, body)).status).toBe(400);
    expect((await report(socket, { ...good, stopped: null })).status).toBe(200);

    const large = 'x'.repeat(100_000);
    expect((await control(socket, 'status', 'POST', large)).status).toBe(200);
    expect((await control(socket, 'hold', 'POST', 'not json')).status).toBe(200);
    expect(await report(socket, good)).toEqual({ status: 200, body: { ok: true } });
    expect((await control(socket, 'resume', 'POST', JSON.stringify(good))).status).toBe(200);
  });

  const watched = async () => {
    const clock = fixedClock(new Date('2026-12-29T13:00:00.000Z'));
    const workerReport = createWorkerReport(clock);
    const board = await startBoard({ workerReport });
    const dir = mkdtempSync(join(tmpdir(), 'ab-ctl-'));
    const socket = join(dir, 'c.sock');
    const channel = await startControlSocket(socket, {
      events: board.events,
      workerReport,
    } as ControlTarget);
    const close = async () => {
      await channel.close();
      await board.close();
      rmSync(dir, { recursive: true, force: true });
    };
    const after = (seconds: number) => clock.set(new Date(clock.now().getTime() + seconds * 1000));
    return { board, socket, after, close };
  };

  it('[api-178] only a report that changes what the board shows announces a change', async () => {
    const { board, socket, after, close } = await watched();
    const heard = await listen(board);
    const announced = async (stopped: unknown) => {
      const before = heard.length;
      expect((await report(socket, { owner: OWNER, machine: 'mac', stopped })).status).toBe(200);
      return heard.slice(before).map((message) => message.kind);
    };
    try {
      expect(await announced(null)).toEqual([]);
      expect(await announced(stop)).toEqual(['change']);
      after(60);
      expect(await announced(stop)).toEqual([]);
      expect(await announced({ ...stop, reason: 'crash' })).toEqual(['change']);
      expect(
        await announced({ ...stop, reason: 'crash', since: '2026-12-29T13:00:00.000Z' }),
      ).toEqual(['change']);
      after(150);
      expect(await announced({ ...stop, reason: 'crash' })).toEqual(['change']);
      expect(await announced(null)).toEqual(['change']);
      expect(await announced(null)).toEqual([]);
    } finally {
      await close();
    }
  });

  it('[api-179] machines/list names a stopped worker only when asked, for 150 s, to its owner, and never a revoked one', async () => {
    const { board, socket, after, close } = await watched();
    const list = async (withStoppedWorkers: boolean) =>
      (
        await call(board, 'client.machines.list', {
          ...(withStoppedWorkers ? { withStoppedWorkers: 'true' } : {}),
        } as never)
      ).body;
    const stoppedOf = async (owner: string) => {
      await report(socket, { owner, machine: 'mac', stopped: stop });
      return (await list(true)).stoppedWorkers;
    };
    try {
      await issue(board, 'mac');
      expect(await stoppedOf(OWNER)).toEqual([{ name: 'mac', ...stop }]);
      expect(await list(false)).not.toHaveProperty('stoppedWorkers');
      after(149);
      expect((await list(true)).stoppedWorkers).toHaveLength(1);
      after(1);
      expect((await list(true)).stoppedWorkers).toEqual([]);
      expect(await stoppedOf('someone-else')).toEqual([]);
      await call(board, 'client.machines.revoke', { name: 'mac' });
      expect(await stoppedOf(OWNER)).toEqual([]);
    } finally {
      await close();
    }
  });

  it('[api-180] advertises stopped-workers only with a control socket', async () => {
    const features = async (env: Env) => {
      const { started } = await boot(env);
      const version = (await (await fetch(`${started.url}/api/version`)).json()) as {
        features: string[];
      };
      return version.features;
    };
    expect(await features({})).toContain('stopped-workers');
    expect(await features({ CONTROL_SOCKET: undefined })).not.toContain('stopped-workers');
  });

  it('[api-120] pair-code answers an XXXX-XXXX code that pairs a key and works once', async () => {
    const { socket, started } = await boot();
    const answer = await control(socket, 'pair-code');
    expect(answer.status).toBe(200);
    const code = answer.body.code as string;
    expect(code).toMatch(PAIR_CODE_SHAPE);
    const pairWith = async () =>
      fetch(`${started.url}/api/pair`, {
        method: 'POST',
        headers: { ...JSON_HEADERS, ...CONTRACT_HEADERS },
        body: JSON.stringify({ code, publicKey: (await newSigner()).publicKey, label: 'device' }),
      });
    expect((await pairWith()).status).toBe(200);
    expect((await pairWith()).status).toBe(403);
  });

  it('[api-120] pair-code is refused when signatures are off and on a login server', async () => {
    const off = await boot({ REQUEST_SIGNATURE: 'off' });
    expect((await control(off.socket, 'pair-code')).status).toBe(409);
    const login = await boot({
      NO_LOGIN_USER: undefined,
      AUTH_MODE: 'login',
      PUBLIC_URL: 'http://localhost:4000',
    });
    expect((await control(login.socket, 'pair-code')).status).toBe(409);
  });

  it('[api-120] rumo-api pair prints a code from the control socket', async () => {
    const { env, started } = await boot();
    const printed = await captured(() => runCli(['pair'], env));
    expect(printed.code).toBe(0);
    expect(printed.out.trim()).toMatch(PAIR_CODE_SHAPE);
    expect((await fetch(`${started.url}/healthz`)).status).toBe(200);
  });

  it('[api-120] pair needs CONTROL_SOCKET and reports an unreachable socket', async () => {
    const missing = await captured(() => runCli(['pair'], {}));
    expect(missing.code).toBe(2);
    expect(missing.err).toContain('CONTROL_SOCKET');
    const unreachable = await captured(() =>
      runCli(['pair'], { CONTROL_SOCKET: join(tmpdir(), 'ab-no-such.sock') }),
    );
    expect(unreachable.code).toBe(1);
    expect(unreachable.out).toBe('');
  });
});
