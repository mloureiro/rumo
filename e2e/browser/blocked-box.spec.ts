import { expect, test } from '@playwright/test';

import { useBoard } from '../src/harness/playwright.js';
import {
  UI_TIMEOUT_MS,
  cardIn,
  createTitled,
  openBoard,
  seedAccount,
  uniqueTitle,
  waitForStatus,
} from '../src/steps/board.js';

test.describe('blocked box', () => {
  const harness = useBoard({
    parts: ['api', 'web'],
    features: ['dependencies'],
    auth: 'no-login',
  });

  test('[web-768] a task that waits for another sits in Blocked until that task is Done, then moves into Todo without a reload', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const blockerTitle = uniqueTitle('blocker');
    const waiterTitle = uniqueTitle('waiter');
    const blocker = await createTitled(account, blockerTitle, {
      prompt: blockerTitle,
      status: 'todo',
    });
    const waiter = await createTitled(account, waiterTitle, {
      prompt: waiterTitle,
      status: 'backlog',
    });
    await account.user.ok('client.tasks.set-waits-for', { id: waiter, waitsFor: [blocker] });
    await account.user.ok('client.tasks.move', { id: waiter, status: 'todo' });

    await openBoard(page, account);
    const blocked = page.getByRole('region', { name: /^blocked/i });
    const todo = page.getByRole('region', { name: /^todo/i });
    await expect(blocked.getByRole('article').filter({ hasText: waiterTitle })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    await expect(todo.getByRole('article').filter({ hasText: waiterTitle })).toHaveCount(0);
    await expect(cardIn(page, 'todo', blockerTitle)).toBeVisible();

    await account.user.ok('client.tasks.move', { id: blocker, status: 'done' });
    await waitForStatus(account, blocker, 'done');

    await expect(cardIn(page, 'todo', waiterTitle)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(blocked).toHaveCount(0);
  });
});
