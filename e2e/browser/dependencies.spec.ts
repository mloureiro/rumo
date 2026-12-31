import { expect, test } from '@playwright/test';

import { useBoard } from '../src/harness/playwright.js';
import {
  RUN_TIMEOUT_MS,
  UI_TIMEOUT_MS,
  cardIn,
  createTitled,
  openBoard,
  seedAccount,
  startWorker,
  statusOf,
  stdinMessages,
  uniqueTitle,
  waitForStatus,
  type Worker,
} from '../src/steps/board.js';

test.describe('dependencies', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['machine-grant', 'dependencies'],
    auth: 'no-login',
  });
  let worker: Worker | null = null;

  test.beforeEach(async () => {
    worker = await startWorker(harness.board, await seedAccount(harness.board));
  });

  test.afterEach(async () => {
    await worker?.stop();
    worker = null;
  });

  test('[api-138] a task that waits for another sits in Todo unstarted until that task is Done, then a worker starts it', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 3);
    const running = worker as Worker;
    const account = await seedAccount(harness.board);
    const blockerTitle = uniqueTitle('blocker');
    const waiterTitle = uniqueTitle('waiter');
    const freeTitle = uniqueTitle('free');
    const blocker = await createTitled(account, blockerTitle, {
      prompt: `${blockerTitle}\n#stub: done\n#stub: move done`,
      status: 'backlog',
      autoDone: true,
    });
    const waiter = await createTitled(account, waiterTitle, {
      prompt: `${waiterTitle}\n#stub: done`,
      status: 'backlog',
    });
    await account.user.ok('client.tasks.set-waits-for', { id: waiter, waitsFor: [blocker] });
    await account.user.ok('client.tasks.move', { id: waiter, status: 'todo' });

    await openBoard(page, account);
    const waiting = page
      .getByRole('region', { name: /^blocked/i })
      .getByRole('article')
      .filter({ hasText: waiterTitle });
    await expect(waiting).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(waiting).toContainText(`Waits for ${blockerTitle}`);

    const free = await createTitled(account, freeTitle, {
      prompt: `${freeTitle}\n#stub: done`,
      status: 'todo',
    });
    await waitForStatus(account, free, 'needs-me');
    expect(await statusOf(account, waiter)).toBe('todo');
    expect((await account.user.ok('client.tasks.get', { id: waiter })).task.machine).toBeNull();
    expect(stdinMessages(running.stubLog()).some((text) => text.includes(waiterTitle))).toBe(false);
    await expect(waiting).toBeVisible();

    await account.user.ok('client.tasks.move', { id: blocker, status: 'todo' });
    await waitForStatus(account, blocker, 'done');

    await waitForStatus(account, waiter, 'needs-me');
    expect(stdinMessages(running.stubLog()).some((text) => text.includes(waiterTitle))).toBe(true);
    await expect(cardIn(page, 'needs-me', waiterTitle)).toBeVisible({ timeout: UI_TIMEOUT_MS });
  });
});
