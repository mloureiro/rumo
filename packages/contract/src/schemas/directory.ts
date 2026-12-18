import { z } from 'zod';

import { sealedField } from '../limits.js';
import { directoryId, isoTime, machineName, projectId, taskId } from './ids.js';

export const MAX_DIRECTORIES = 200;

export const directoryInput = z
  .object({
    id: directoryId,
    path: sealedField('directory.path'),
    repo: sealedField('directory.repo').nullable(),
    projectId: projectId.optional(),
  })
  .strict();

export const directoryList = z.array(directoryInput).max(MAX_DIRECTORIES);

export const wireDirectory = z
  .object({
    id: directoryId,
    path: sealedField('directory.path'),
    repo: sealedField('directory.repo').nullable(),
    projectId,
  })
  .strict();

export const listedDirectory = wireDirectory.extend({ lastUsedAt: isoTime.nullable().optional() });

export const DIRECTORY_REFUSALS = [
  'not-found',
  'not-a-directory',
  'already-listed',
  'too-many',
] as const;

export const directoryRefusal = z.enum(DIRECTORY_REFUSALS);

export const MAX_PENDING_DIRECTORY_REQUESTS = 20;

export const NO_DIRECTORY_IN_PROJECT = 'no directory in the project on this machine';

export const DIRECTORY_REQUEST_STATES = ['pending', 'refused'] as const;

export const directoryRequestInput = z
  .object({
    id: directoryId,
    machine: machineName,
    projectId,
    path: sealedField('directory.path'),
  })
  .strict();

export const wireDirectoryRequest = z
  .object({
    id: directoryId,
    machine: machineName,
    projectId,
    path: sealedField('directory.path'),
    state: z.enum(DIRECTORY_REQUEST_STATES),
    reason: directoryRefusal.nullable(),
    createdAt: isoTime,
  })
  .strict();

export const machineDirectoryRequest = z
  .object({ id: directoryId, projectId, path: sealedField('directory.path') })
  .strict();

export const directoryRequestAnswer = z.discriminatedUnion('outcome', [
  z.object({ id: directoryId, outcome: z.literal('added') }).strict(),
  z.object({ id: directoryId, outcome: z.literal('refused'), reason: directoryRefusal }).strict(),
]);

export const DIRECTORY_USER_KINDS = ['task', 'schedule'] as const;

export const legacyDirectoryUse = z
  .object({
    kind: z.enum(DIRECTORY_USER_KINDS),
    id: taskId,
    legacyDirectory: sealedField('workdir'),
  })
  .strict();

export const directoryAssignment = z
  .object({ kind: z.enum(DIRECTORY_USER_KINDS), id: taskId, directoryId })
  .strict();

export type DirectoryInput = z.infer<typeof directoryInput>;
export type WireDirectory = z.infer<typeof wireDirectory>;
export type ListedDirectory = z.infer<typeof listedDirectory>;
export type DirectoryRequestInput = z.infer<typeof directoryRequestInput>;
export type DirectoryRefusal = z.infer<typeof directoryRefusal>;
export type WireDirectoryRequest = z.infer<typeof wireDirectoryRequest>;
export type MachineDirectoryRequest = z.infer<typeof machineDirectoryRequest>;
export type DirectoryRequestAnswer = z.infer<typeof directoryRequestAnswer>;
