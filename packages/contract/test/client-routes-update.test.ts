import { describe, expect, it } from 'vitest';

import { FEATURES, routeByName, uiUpdateState, type AnyRoute } from '../src/index.js';

const route = (name: string): AnyRoute => routeByName(name as never);

const ROUTES = [
  ['client.update.get', 'GET', '/api/client/update/get'],
  ['client.update.check', 'POST', '/api/client/update/check'],
  ['client.update.start', 'POST', '/api/client/update/start'],
  ['client.update.cancel', 'POST', '/api/client/update/cancel'],
  ['client.update.back', 'POST', '/api/client/update/back'],
  ['client.update.auto', 'POST', '/api/client/update/auto'],
] as const;

const time = '2026-12-29T10:00:00.000Z';
const task = { id: 'FIUAP1zC', state: 'missing', continua: true, reason: 'check the board' };
const state = {
  v: 1,
  installed: '0.0.4',
  latest: { server: '0.0.5', web: null },
  lastCheck: { at: time, ok: true, reason: null, goodAt: time },
  checking: false,
  job: {
    kind: 'server',
    when: 'idle',
    by: 'owner',
    queuedAt: time,
    step: 'waiting',
    from: '0.0.4',
    to: '0.0.5',
    back: false,
    waitingFor: ['n0KSbrxO'],
    tasks: [{ id: 'n0KSbrxO', state: null }],
  },
  result: {
    kind: 'server',
    outcome: 'updated',
    reason: null,
    from: '0.0.3',
    to: '0.0.4',
    startedAt: time,
    endedAt: time,
    back: false,
    code: null,
    tasks: [task],
  },
  auto: null,
  held: [],
  trust: 'checksum',
  blocked: { code: 'keychain', message: 'macOS would ask', stops: 'auto' },
  canGoBack: '0.0.3',
  goBackRefused: null,
};

describe('client routes: updates', () => {
  it('[contract-032] declares the update routes behind server-update and the updates module', () => {
    expect(FEATURES).toContain('server-update');
    for (const [name, method, path] of ROUTES) {
      expect(route(name)).toMatchObject({
        method,
        path,
        auth: 'client',
        feature: 'server-update',
        module: 'updates',
      });
    }
  });

  it('[contract-032] no update request takes a version, a path or an address', () => {
    const bodies: Record<string, object> = {
      'client.update.start': { when: 'now' },
      'client.update.auto': { on: true },
    };
    for (const [name] of ROUTES) {
      const { request } = route(name);
      const body = bodies[name] ?? {};
      expect(request.safeParse(body).success, name).toBe(true);
      for (const extra of ['version', 'path', 'url'])
        expect(request.safeParse({ ...body, [extra]: '9.9.9' }).success, name).toBe(false);
    }
  });

  it('[contract-033] the state is read as the server app sends it', () => {
    expect(uiUpdateState.parse(state)).toEqual(state);
  });

  it('[contract-036] carries what a browser client update needs, and reads a state without it', () => {
    const web = {
      ...state,
      installedWeb: '0.0.4',
      latest: { server: null, web: '0.0.6', webWithServer: true },
      canGoBackWeb: '0.0.3',
      running: ['n0KSbrxO'],
    };
    expect(uiUpdateState.parse(web)).toEqual(web);
    expect(uiUpdateState.parse(state)).not.toHaveProperty('running');
  });

  it('[contract-033] a key the contract does not know is dropped at every level', () => {
    const extra = { restart: { tasks: [] } };
    const newer = {
      ...state,
      ...extra,
      latest: { ...state.latest, ...extra },
      lastCheck: { ...state.lastCheck, ...extra },
      job: { ...state.job, ...extra, tasks: [{ ...state.job.tasks[0], ...extra }] },
      result: { ...state.result, ...extra, tasks: [{ ...task, ...extra }] },
      blocked: { ...state.blocked, ...extra },
    };
    expect(uiUpdateState.parse(newer)).toEqual(state);
  });

  it('[contract-033] a value the contract does not know reads as unknown', () => {
    const parsed = uiUpdateState.parse({
      ...state,
      job: { ...state.job, kind: 'x', when: 'x', by: 'x', step: 'x' },
      result: { ...state.result, outcome: 'x', tasks: [{ ...task, state: 'x' }] },
      auto: { on: true },
      trust: 'x',
      blocked: { ...state.blocked, stops: 'x' },
    });
    expect(parsed.job).toMatchObject({
      kind: 'unknown',
      when: 'unknown',
      by: 'unknown',
      step: 'unknown',
    });
    expect(parsed.result?.outcome).toBe('unknown');
    expect(parsed.result?.tasks[0]?.state).toBe('unknown');
    expect(parsed.auto).toBeNull();
    expect(parsed.trust).toBe('unknown');
    expect(parsed.blocked?.stops).toBe('unknown');
  });
});
