import net from 'node:net';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createBoard,
  missingFeatures,
  probeBoard,
  resolveDatabaseKind,
} from '../src/harness/board.js';
import { E2E_ROOT } from '../src/harness/paths.js';
import { freePort, LOOPBACK } from '../src/harness/ports.js';
import { featureSkipReason, partSkipReason } from '../src/harness/skip.js';

const fakeApi = path.join(E2E_ROOT, 'test', 'fixtures', 'fake-api.ts');

describe('missingFeatures', () => {
  it('lists declared features the server lacks, with their labels', () => {
    const missing = missingFeatures(['projects', 'forks', 'legacy-dirs'], ['projects']);
    expect(missing).toEqual([
      { name: 'forks', label: 'forks' },
      { name: 'legacy-dirs', label: 'legacy directory conversion' },
    ]);
    expect(featureSkipReason(missing)).toBe('missing feature: forks (forks)');
  });

  it('is empty when the server serves every declared feature', () => {
    expect(missingFeatures(['projects'], ['projects', 'forks'])).toEqual([]);
  });
});

describe('part skip reason', () => {
  it('names the first missing part and its path', () => {
    expect(partSkipReason([{ part: 'api', path: 'apps/api/dist/main.js' }])).toBe(
      'part missing: api (apps/api/dist/main.js)',
    );
  });
});

describe('resolveDatabaseKind', () => {
  const url = { E2E_POSTGRES_URL: 'postgres://localhost/postgres' };

  it('uses postgres only when allowed and configured', () => {
    expect(resolveDatabaseKind({}, true, url)).toBe('postgres');
    expect(resolveDatabaseKind({}, false, url)).toBe('pglite');
    expect(resolveDatabaseKind({}, true, {})).toBe('pglite');
  });

  it('lets a file force PGlite', () => {
    expect(resolveDatabaseKind({ database: 'pglite' }, true, url)).toBe('pglite');
  });
});

describe('createBoard', () => {
  const stops: (() => Promise<void>)[] = [];
  const originalBin = process.env.RUMO_API_BIN;

  afterEach(async () => {
    for (const stop of stops.splice(0)) await stop();
    if (originalBin === undefined) delete process.env.RUMO_API_BIN;
    else process.env.RUMO_API_BIN = originalBin;
  });

  it('yields missing feature: <name> (<label>) for a feature the version answer lacks', async () => {
    process.env.RUMO_API_BIN = fakeApi;
    const board = await createBoard({
      parts: ['api'],
      features: ['projects', 'forks'],
      auth: 'no-login',
      database: 'pglite',
      env: { FAKE_API_FEATURES: JSON.stringify(['projects']) },
    });
    stops.push(() => board.stop());
    expect(board.serverFeatures).toEqual(['projects']);
    expect(featureSkipReason(board.missingFeatures)).toBe('missing feature: forks (forks)');
    expect(featureSkipReason(board.missing(['watches']))).toBe(
      'missing feature: watches (watches)',
    );
  });

  it('refuses a declaration without the api part', async () => {
    await expect(
      createBoard({ parts: ['cli'], features: [], auth: 'no-login', database: 'pglite' }),
    ).rejects.toThrow(/api part/);
  });
});

describe('probeBoard', () => {
  const stops: (() => Promise<void>)[] = [];
  const originalBin = process.env.RUMO_API_BIN;

  afterEach(async () => {
    for (const stop of stops.splice(0)) await stop();
    if (originalBin === undefined) delete process.env.RUMO_API_BIN;
    else process.env.RUMO_API_BIN = originalBin;
  });

  async function fakeBoard() {
    process.env.RUMO_API_BIN = fakeApi;
    const board = await createBoard({
      parts: ['api'],
      features: [],
      auth: 'no-login',
      database: 'pglite',
    });
    stops.push(() => board.stop());
    return board;
  }

  it('reports the status and the time of an answer', async () => {
    const board = await fakeBoard();
    expect(await probeBoard(`${board.url}/healthz`)).toMatch(
      /^GET http:\/\/127\.0\.0\.1:\d+\/healthz from Node answered 200 after \d+ ms$/,
    );
    expect(await probeBoard(board.url)).toMatch(/ from Node answered 404 after \d+ ms$/);
  });

  it('reports a refused connection once nothing listens', async () => {
    const url = `http://${LOOPBACK}:${await freePort()}`;
    expect(await probeBoard(url)).toMatch(/ from Node failed after \d+ ms: .*ECONNREFUSED/);
  });

  it('gives up on a server that accepts the connection and never answers', async () => {
    const sockets: net.Socket[] = [];
    const silent = net.createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) => silent.listen(0, LOOPBACK, resolve));
    stops.push(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => silent.close(resolve));
    });
    const { port } = silent.address() as net.AddressInfo;
    expect(await probeBoard(`http://${LOOPBACK}:${port}`, 200)).toMatch(
      / from Node failed after \d+ ms: .*timeout/i,
    );
  });
});
