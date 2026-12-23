import { expect } from 'vitest';

import type { Database } from '../../src/modules/database/index.js';
import { moveTask, setTaskClosed } from '../../src/modules/tasks/index.js';
import { claimTask } from './runnable.js';

export const expectHeldUntilStarted = async (
  database: Database,
  owner: string,
  id: string,
): Promise<void> => {
  const claim = () => database.withOwner(owner, (tx) => claimTask(tx, id, 'reopening-host'));
  await database.withOwner(owner, (tx) => setTaskClosed(tx, id, false, { by: owner }));
  await expect(claim()).rejects.toMatchObject({ code: 'conflict' });
  await database.withOwner(owner, (tx) =>
    moveTask(tx, { id, status: 'todo', startInput: `abe1.${'S'.repeat(60)}` }, owner),
  );
  await expect(claim()).resolves.toMatchObject({ status: 'running' });
};
