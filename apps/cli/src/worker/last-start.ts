import { readFileSync } from 'node:fs';
import path from 'node:path';

import { taskId } from '@rumo/contract';

import { writeSecretFile } from '../profile/files.js';

export interface LastStartStore {
  record(task: string, startedAt: string): void;
  read(task: string): string | null;
}

export function createLastStartStore(stateDir: string): LastStartStore {
  const directory = path.join(stateDir, 'last-starts');
  const file = (task: string): string => path.join(directory, taskId.parse(task));
  return {
    record(task, startedAt) {
      writeSecretFile(file(task), `${startedAt}\n`);
    },
    read(task) {
      try {
        const startedAt = readFileSync(file(task), 'utf8').trim();
        return Number.isNaN(Date.parse(startedAt)) ? null : startedAt;
      } catch {
        return null;
      }
    },
  };
}
