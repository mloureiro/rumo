import { z } from 'zod';

import { emptyResult } from '../../schemas/common.js';
import { modelName, projectId } from '../../schemas/ids.js';
import { effort } from '../../schemas/task.js';
import { clientCommand, clientQuery } from '../route.js';

const runDefaults = { feature: 'run-defaults' } as const;

const defaults = {
  model: modelName.nullable(),
  effort: effort.nullable(),
};

export const getClientRunDefaultsRoute = clientQuery('run-defaults/get', {
  request: z.object({}).strict(),
  response: z
    .object({
      account: z.object(defaults).strict(),
      projects: z.array(z.object({ projectId, ...defaults }).strict()),
    })
    .strict(),
  ...runDefaults,
});

export const setClientRunDefaultsRoute = clientCommand('run-defaults/set', {
  request: z
    .object({
      projectId: projectId.optional(),
      model: defaults.model.optional(),
      effort: defaults.effort.optional(),
    })
    .strict()
    .refine((request) => request.model !== undefined || request.effort !== undefined, {
      message: 'at least one setting',
    }),
  response: emptyResult,
  errors: ['not-found'],
  ...runDefaults,
});

export const clientRunDefaultsRoutes = [
  getClientRunDefaultsRoute,
  setClientRunDefaultsRoute,
] as const;
