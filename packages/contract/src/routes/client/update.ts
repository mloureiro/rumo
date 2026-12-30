import { z } from 'zod';

import { uiUpdateState } from '../../schemas/update.js';
import { clientCommand, clientQuery } from '../route.js';

const update = { feature: 'server-update', module: 'updates' } as const;
const nothing = z.object({}).strict();

export const getClientUpdateRoute = clientQuery('update/get', {
  request: nothing,
  response: uiUpdateState,
  errors: ['forbidden'],
  ...update,
});

export const checkClientUpdateRoute = clientCommand('update/check', {
  request: nothing,
  response: uiUpdateState,
  errors: ['forbidden', 'conflict'],
  ...update,
});

export const startClientUpdateRoute = clientCommand('update/start', {
  request: z.object({ when: z.enum(['idle', 'now']) }).strict(),
  response: uiUpdateState,
  errors: [
    'forbidden',
    'conflict',
    'update-job-running',
    'update-nothing-newer',
    'update-blocked',
    'update-failed',
  ],
  ...update,
});

export const cancelClientUpdateRoute = clientCommand('update/cancel', {
  request: nothing,
  response: uiUpdateState,
  errors: ['forbidden', 'conflict', 'update-no-job', 'update-too-late'],
  ...update,
});

export const backClientUpdateRoute = clientCommand('update/back', {
  request: nothing,
  response: uiUpdateState,
  errors: [
    'forbidden',
    'conflict',
    'update-job-running',
    'update-blocked',
    'update-cannot-go-back',
    'update-failed',
  ],
  ...update,
});

export const autoClientUpdateRoute = clientCommand('update/auto', {
  request: z.object({ on: z.boolean() }).strict(),
  response: uiUpdateState,
  errors: [
    'forbidden',
    'conflict',
    'update-job-running',
    'update-failed',
    'update-auto-unavailable',
  ],
  ...update,
});

export const clientUpdateRoutes = [
  getClientUpdateRoute,
  checkClientUpdateRoute,
  startClientUpdateRoute,
  cancelClientUpdateRoute,
  backClientUpdateRoute,
  autoClientUpdateRoute,
] as const;
