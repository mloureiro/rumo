import { z } from 'zod';

// The server app that answers can be newer than this contract, so no object here is strict and a
// value this contract does not know reads as `unknown` instead of failing the whole state.
const kind = z.enum(['server', 'web', 'unknown']).catch('unknown');
const when = z.enum(['idle', 'now', 'unknown']).catch('unknown');
const by = z.enum(['owner', 'auto', 'unknown']).catch('unknown');
const step = z
  .enum([
    'queued',
    'downloading',
    'waiting',
    'stopping',
    'copying',
    'replacing',
    'starting',
    'returning',
    'unknown',
  ])
  .catch('unknown');
const outcome = z.enum(['updated', 'failed', 'went-back', 'unknown']).catch('unknown');
const taskState = z.enum(['back', 'moved-on', 'nudged', 'missing', 'unknown']).catch('unknown');

export const uiUpdateTask = z.object({
  id: z.string(),
  state: taskState.nullable(),
  continua: z.boolean().optional(),
  reason: z.string().nullable().optional(),
});

export const uiUpdateJob = z.object({
  kind,
  when,
  by,
  queuedAt: z.string(),
  step,
  from: z.string(),
  to: z.string(),
  back: z.boolean(),
  waitingFor: z.array(z.string()),
  tasks: z.array(uiUpdateTask),
});

export const uiUpdateResult = z.object({
  kind,
  outcome,
  reason: z.string().nullable(),
  from: z.string(),
  to: z.string(),
  startedAt: z.string(),
  endedAt: z.string(),
  back: z.boolean(),
  code: z.string().nullable(),
  tasks: z.array(uiUpdateTask),
});

export const uiUpdateState = z.object({
  v: z.number(),
  installed: z.string(),
  installedWeb: z.string().nullable().optional(),
  latest: z.object({
    server: z.string().nullable(),
    web: z.string().nullable(),
    webWithServer: z.boolean().optional(),
  }),
  lastCheck: z
    .object({
      at: z.string(),
      ok: z.boolean(),
      reason: z.string().nullable(),
      goodAt: z.string().nullable(),
    })
    .nullable(),
  checking: z.boolean(),
  job: uiUpdateJob.nullable(),
  result: uiUpdateResult.nullable(),
  auto: z.boolean().nullable().catch(null),
  held: z.array(z.string()),
  heldWeb: z.array(z.string()).optional(),
  trust: z.enum(['signature', 'checksum', 'unknown']).catch('unknown'),
  blocked: z
    .object({
      code: z.string(),
      message: z.string(),
      stops: z.enum(['all', 'auto', 'unknown']).catch('unknown'),
    })
    .nullable(),
  canGoBack: z.string().nullable(),
  goBackRefused: z.string().nullable(),
  canGoBackWeb: z.string().nullable().optional(),
  running: z.array(z.string()).optional(),
});

export type UiUpdateTask = z.output<typeof uiUpdateTask>;
export type UiUpdateJob = z.output<typeof uiUpdateJob>;
export type UiUpdateResult = z.output<typeof uiUpdateResult>;
export type UiUpdateState = z.output<typeof uiUpdateState>;
