import path from 'node:path';

import {
  answerDirectoryRequestRoute,
  directoryRequestsRoute,
  type DirectoryRefusal,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';

import type { Context } from '../commands/context.js';
import { MAX_DIRS } from '../config/schema.js';
import { ApiError } from '../transport/errors.js';
import type { Session } from '../transport/session.js';
import { pathKind, repoOf } from './add.js';
import { writeDirectories } from './edit.js';
import { normalizePath, readLocalDirectories } from './local.js';
import { machineDirectories } from './sync.js';

interface Request {
  readonly id: string;
  readonly projectId: string;
  readonly path: string;
}

type Outcome = { readonly kind: 'added' } | { readonly kind: 'refused'; reason: DirectoryRefusal };

async function openPath(s: Session, request: Request): Promise<string | null> {
  try {
    return await open(s.keys, bindings.directoryPath(request.id), request.path);
  } catch {
    return null;
  }
}

async function add(ctx: Context, s: Session, request: Request, target: string): Promise<Outcome> {
  const local = readLocalDirectories(ctx.dirs.config);
  const same = local.entries.find((entry) => entry.id === request.id);
  if (same !== undefined && normalizePath(same.path) === target) {
    await machineDirectories(s, local, new Map([[request.id, request.projectId]]));
    return { kind: 'added' };
  }
  const kind = pathKind(target);
  if (kind === 'missing') return { kind: 'refused', reason: 'not-found' };
  if (kind === 'file') return { kind: 'refused', reason: 'not-a-directory' };
  if (same !== undefined || local.entries.some((entry) => normalizePath(entry.path) === target)) {
    return { kind: 'refused', reason: 'already-listed' };
  }
  if (local.entries.length >= MAX_DIRS) return { kind: 'refused', reason: 'too-many' };
  const entry = {
    id: request.id,
    path: target,
    repo: await repoOf(ctx, target),
    label: null,
    lane: null,
    ciIgnore: [],
  };
  const next = [...local.entries, entry];
  await machineDirectories(
    s,
    { ...local, configured: true, entries: next },
    new Map([[request.id, request.projectId]]),
  );
  writeDirectories(ctx.dirs.config, next);
  return { kind: 'added' };
}

async function answer(s: Session, id: string, outcome: Outcome): Promise<void> {
  try {
    await s.command(
      answerDirectoryRequestRoute,
      outcome.kind === 'added'
        ? { id, outcome: 'added' }
        : { id, outcome: 'refused', reason: outcome.reason },
    );
  } catch (error) {
    if (!(error instanceof ApiError && error.code === 'not-found')) throw error;
  }
}

export async function applyDirectoryRequests(
  ctx: Context,
  s: Session,
  log: (line: string) => void,
): Promise<void> {
  if (s.dryRun || !s.supports('project-directories')) return;
  const listed = await s.command(directoryRequestsRoute, {});
  for (const request of listed?.requests ?? []) {
    const text = await openPath(s, request);
    if (text === null) {
      log(`WARN directory request ${request.id} skipped: its path cannot be opened`);
      continue;
    }
    try {
      const outcome: Outcome = path.isAbsolute(text)
        ? await add(ctx, s, request, normalizePath(text))
        : { kind: 'refused', reason: 'not-found' };
      await answer(s, request.id, outcome);
      log(
        outcome.kind === 'added'
          ? `DIRECTORY added from the board ${request.id}`
          : `DIRECTORY refused from the board ${request.id}: ${outcome.reason}`,
      );
    } catch (error) {
      log(
        `WARN directory request ${request.id} not applied: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
