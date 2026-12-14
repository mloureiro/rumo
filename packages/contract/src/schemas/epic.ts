import { z } from 'zod';

import { sealedField } from '../limits.js';
import { epicId, isoTime, projectId, taskId } from './ids.js';

export const wireEpic = z
  .object({
    id: epicId,
    projectId,
    name: sealedField('epic.name'),
    icon: sealedField('epic.icon').nullable(),
    closedAt: isoTime.nullable(),
    createdAt: isoTime,
    updatedAt: isoTime,
  })
  .strict();

export const epicCreate = z
  .object({
    id: epicId,
    taskId,
    name: sealedField('epic.name'),
    icon: sealedField('epic.icon').nullable(),
  })
  .strict();

export const epicUpdate = z
  .object({
    id: epicId,
    name: sealedField('epic.name').optional(),
    icon: sealedField('epic.icon').nullable().optional(),
  })
  .strict()
  .refine((request) => request.name !== undefined || request.icon !== undefined, {
    message: 'at least one setting',
  });

export const epicRef = z.object({ id: epicId }).strict();

export type WireEpic = z.infer<typeof wireEpic>;
