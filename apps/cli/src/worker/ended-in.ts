import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { sessionId, taskId } from '@rumo/contract';

import { isRecord } from '../domain/values.js';

export interface EndedInStore {
  record(task: string, session: string, dir: string): void;
  read(task: string, session: string): string | null;
}

export type RealPath = (target: string) => string | null;

export const endedInDirectory = (stateDir: string): string => path.join(stateDir, 'session-dirs');

export const realPathOrNull: RealPath = (target) => {
  try {
    return realpathSync.native(target);
  } catch {
    return null;
  }
};

export function createEndedInStore(stateDir: string): EndedInStore {
  const directory = endedInDirectory(stateDir);
  const file = (task: string): string => {
    taskId.parse(task);
    return path.join(directory, `${task}.json`);
  };
  return {
    record(task, session, dir) {
      sessionId.parse(session);
      if (!path.isAbsolute(dir)) throw new Error('the ended-in directory must be absolute');
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(file(task), JSON.stringify({ session: session.toLowerCase(), dir }), {
        mode: 0o600,
      });
    },
    read(task, session) {
      if (!sessionId.safeParse(session).success) return null;
      try {
        const parsed: unknown = JSON.parse(readFileSync(file(task), 'utf8'));
        if (!isRecord(parsed) || typeof parsed.session !== 'string') return null;
        if (parsed.session.toLowerCase() !== session.toLowerCase()) return null;
        return typeof parsed.dir === 'string' && path.isAbsolute(parsed.dir) ? parsed.dir : null;
      } catch {
        return null;
      }
    },
  };
}

export function listedCover(dir: string, listed: readonly string[], realpath: RealPath): boolean {
  const real = realpath(dir);
  if (real === null) return false;
  return listed.some((entry) => {
    const root = realpath(entry);
    if (root === null) return false;
    const relative = path.relative(root, real);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  });
}
