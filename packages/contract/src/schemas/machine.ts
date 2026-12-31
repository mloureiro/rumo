import { z } from 'zod';

import { MAX_ENGINES } from '../engines.js';
import { EFFORTS } from '../enums.js';
import { blindIndexString, keyIdString, sealedField } from '../limits.js';
import { engineName, feedRequest, isoTime, machineName, modelName } from './ids.js';

export const MAX_FEED_REQUEST_ACKS = 150;
export const MAX_SHARED_VERSION = 2_147_483_647;

export const MAX_ENGINE_MODELS = 64;

const catalogEngineModel = z
  .object({
    id: modelName,
    name: z.string().min(1).max(128),
    efforts: z.array(z.enum(EFFORTS)).max(EFFORTS.length),
    default: z.literal(true).optional(),
  })
  .strict();

export const catalogEngine = z
  .object({
    id: engineName,
    version: z.string().min(1).max(64).nullable(),
    supported: z.boolean(),
    problem: z.string().min(1).max(512).optional(),
    models: z.array(catalogEngineModel).max(MAX_ENGINE_MODELS).optional(),
  })
  .strict();

export const catalogEngines = z.array(catalogEngine).max(MAX_ENGINES);

export const machineSummary = z
  .object({ name: machineName, lastSeenAt: isoTime.nullable(), current: z.boolean() })
  .strict();

export const minClientLevels = z
  .object({ cli: z.number().int().min(1), web: z.number().int().min(1) })
  .strict();

export const serverBuild = z
  .object({ version: z.string().min(1).max(64), commit: z.string().min(1).max(64).nullable() })
  .strict();

export const versionAnswer = z
  .object({
    contract: z.number().int().min(1),
    minClient: minClientLevels,
    minServer: z.number().int().min(1),
    features: z.array(z.string()),
    server: serverBuild,
    owner: z.string().min(1).max(256),
    keyId: keyIdString.nullable(),
    machine: machineName,
    cli: z.string().min(1).max(64).nullable(),
    catalogIndex: blindIndexString.nullable(),
    usageIndex: blindIndexString.nullable(),
    feedsIndex: blindIndexString.nullable(),
    feedRequests: z.array(feedRequest),
    agentsVersion: z.number().int().min(1).max(MAX_SHARED_VERSION).nullable(),
    legacyDirs: z.boolean(),
    grant: z.boolean(),
    requestSignature: z.boolean(),
  })
  .strict();

export const sharedDocument = (field: 'agents.shared' | 'titles') =>
  z
    .object({
      version: z.number().int().min(1).max(MAX_SHARED_VERSION),
      document: sealedField(field),
    })
    .strict();

export type CatalogEngine = z.infer<typeof catalogEngine>;
export type MachineSummary = z.infer<typeof machineSummary>;
export type VersionAnswer = z.infer<typeof versionAnswer>;
