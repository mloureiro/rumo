import { routes } from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import { emptyCredentialStore } from '../src/auth/index.js';
import { systemClock } from '../src/clock.js';
import type { ServerContext } from '../src/context.js';
import { HANDLER_SETS } from '../src/handlers/index.js';
import { handlerTable } from '../src/http/handler.js';
import { stubDatabase } from '../src/modules/database/index.js';
import { createMemoryEvents } from '../src/modules/events/index.js';
import { createWorkerReport } from '../src/modules/machine/index.js';
import { loadConfig } from '../src/modules/index.js';
import { createOpenStreams } from '../src/streams.js';
import { noLoginEnv } from './helpers.js';

const context: ServerContext = {
  config: loadConfig(noLoginEnv()),
  clock: systemClock,
  services: {
    database: stubDatabase('pglite', async () => {}),
    credentials: emptyCredentialStore,
    streams: createOpenStreams(),
    events: createMemoryEvents(),
    workerReport: createWorkerReport(systemClock),
  },
  listeningPort: () => 0,
};

describe('served routes', () => {
  it('[contract-003] the server has a handler for every declared route and for no other', () => {
    const served = Object.entries(handlerTable(context, HANDLER_SETS))
      .filter(([, handler]) => handler !== undefined)
      .map(([name]) => name);
    const declared: string[] = routes.map((route) => route.name);

    expect(served.sort()).toEqual(declared.sort());
  });
});
