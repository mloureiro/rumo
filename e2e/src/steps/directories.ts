import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';

import { bindings } from '@rumo/sealing';

import type { UnlockedKey } from '../fixtures/keys.js';
import type { EnrolledMachine } from '../fixtures/machines.js';

export async function registerDirectory(
  machine: EnrolledMachine,
  key: UnlockedKey,
  name = 'work',
): Promise<string> {
  const directory = machine.tmp.path(name);
  mkdirSync(directory, { recursive: true });
  const id = randomUUID();
  await machine.ok('machine.set-dirs', {
    directories: [
      {
        id,
        path: await key.seal(bindings.directoryPath(id), directory),
        repo: null,
      },
    ],
  });
  return directory;
}
