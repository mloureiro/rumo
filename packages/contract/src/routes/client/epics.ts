import { z } from 'zod';

import { epicCreate, epicRef, epicUpdate, wireEpic } from '../../schemas/epic.js';
import { emptyResult } from '../../schemas/common.js';
import { queryBoolean } from '../../schemas/query.js';
import { clientCommand, clientQuery } from '../route.js';

const epics = { feature: 'epics' } as const;

export const listClientEpicsRoute = clientQuery('epics/list', {
  request: z.object({ withRoot: queryBoolean.optional() }).strict(),
  response: z.object({ epics: z.array(wireEpic) }).strict(),
  ...epics,
});

export const createClientEpicRoute = clientCommand('epics/create', {
  request: epicCreate,
  response: emptyResult,
  errors: ['not-found', 'conflict'],
  ...epics,
});

export const updateClientEpicRoute = clientCommand('epics/update', {
  request: epicUpdate,
  response: emptyResult,
  errors: ['not-found'],
  ...epics,
});

export const closeClientEpicRoute = clientCommand('epics/close', {
  request: epicRef,
  response: emptyResult,
  errors: ['not-found'],
  ...epics,
});

export const reopenClientEpicRoute = clientCommand('epics/reopen', {
  request: epicRef,
  response: emptyResult,
  errors: ['not-found'],
  ...epics,
});

export const deleteClientEpicRoute = clientCommand('epics/delete', {
  request: epicRef,
  response: emptyResult,
  errors: ['not-found'],
  ...epics,
});

export const clientEpicRoutes = [
  listClientEpicsRoute,
  createClientEpicRoute,
  updateClientEpicRoute,
  closeClientEpicRoute,
  reopenClientEpicRoute,
  deleteClientEpicRoute,
] as const;
