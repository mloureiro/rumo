import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { project } from '../src/db/schema/index.js';
import { HANDLER_SETS } from '../src/handlers/index.js';
import { loadConfig } from '../src/modules/index.js';
import { createMemoryEvents, type EventMessage } from '../src/modules/events/index.js';
import { createServer } from '../src/server.js';
import { createOpenStreams } from '../src/streams.js';
import {
  CONTRACT_HEADERS,
  JSON_HEADERS,
  MACHINE_TOKEN,
  knownMachine,
  noLoginEnv,
} from './helpers.js';
import { envelope, seedUser } from './integration/support.js';
import { TARGETS, type OpenedTarget } from './integration/targets.js';

const pglite = TARGETS[0]!;

describe('task writes announce the project they changed', () => {
  let opened: OpenedTarget;
  let app: Awaited<ReturnType<typeof createServer>>;
  let projectId: string;
  const heard: EventMessage[] = [];

  beforeAll(async () => {
    opened = await pglite.open();
    ({ projectId } = await seedUser(opened.database, 'owner'));
    const events = createMemoryEvents();
    await events.subscribe('owner', (message) => heard.push(message));
    app = await createServer(
      loadConfig(noLoginEnv()),
      {
        database: opened.database,
        credentials: knownMachine,
        streams: createOpenStreams(),
        events,
      },
      { handlerSets: HANDLER_SETS },
    );
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await opened.cleanup();
  });

  it('[api-104] a client create raises changed for the project of the new task', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/client/tasks/create',
      headers: { ...JSON_HEADERS, ...CONTRACT_HEADERS },
      payload: { id: 'announced-1', title: envelope(41), input: envelope(42), when: 'backlog' },
    });
    expect(created.statusCode).toBe(200);
    expect(heard).toContainEqual({ kind: 'change', projectId });
    expect(heard).not.toContainEqual({ kind: 'change' });
  });

  it('[api-159] applying a polished prompt raises changed for the parent and the follow-up projects', async () => {
    const otherProject = randomUUID();
    await opened.database.withOwner('owner', (tx) =>
      tx.insert(project).values({ id: otherProject, name: envelope(), position: 3 }),
    );
    const call = (side: 'client' | 'machine', command: string, payload: object) =>
      app.inject({
        method: 'POST',
        url: `/api/${side}/${command}`,
        headers: {
          ...JSON_HEADERS,
          ...CONTRACT_HEADERS,
          ...(side === 'machine' ? { authorization: `Bearer ${MACHINE_TOKEN}` } : {}),
        },
        payload,
      });
    const sealed = { title: envelope(41), input: envelope(42) };
    await call('client', 'tasks/create', { id: 'polished', ...sealed, when: 'backlog' });
    await call('machine', 'add-task', {
      id: 'polisher',
      ...sealed,
      parentId: 'polished',
      projectId: otherProject,
    });
    await call('machine', 'add-note', { id: 'polisher', body: envelope(), kind: 'polish' });
    const notes = await call('machine', 'read-notes', { id: 'polisher' });
    heard.length = 0;
    const applied = await call('client', 'tasks/apply-polish', {
      id: 'polished',
      polishId: notes.json().notes[0].id,
      ...sealed,
      previous: { body: envelope() },
    });
    expect(applied.statusCode).toBe(200);
    expect(heard).toContainEqual({ kind: 'change', projectId });
    expect(heard).toContainEqual({ kind: 'change', projectId: otherProject });
  });

  it('[api-146] turning the switch on raises changed for every project a late start wrote to', async () => {
    const otherProject = randomUUID();
    await opened.database.withOwner('owner', (tx) =>
      tx.insert(project).values({ id: otherProject, name: envelope(), position: 2 }),
    );
    const call = (side: 'client' | 'machine', command: string, payload: object) =>
      app.inject({
        method: 'POST',
        url: `/api/${side}/${command}`,
        headers: {
          ...JSON_HEADERS,
          ...CONTRACT_HEADERS,
          ...(side === 'machine' ? { authorization: `Bearer ${MACHINE_TOKEN}` } : {}),
        },
        payload,
      });
    const sealed = { title: envelope(41), input: envelope(42) };
    await call('client', 'tasks/create', { id: 'switched', ...sealed, when: 'backlog' });
    await call('machine', 'add-task', {
      id: 'elsewhere',
      ...sealed,
      createdBy: 'agent',
      parentId: 'switched',
      projectId: otherProject,
    });
    heard.length = 0;
    await call('client', 'tasks/configure', { id: 'switched', startsFollowUps: true });
    expect(heard).toContainEqual({ kind: 'change', projectId });
    expect(heard).toContainEqual({ kind: 'change', projectId: otherProject });
  });
});
