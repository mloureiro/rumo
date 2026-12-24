import { expect, test } from '@playwright/test';

import { useBoard } from '../src/harness/playwright.js';
import {
  UI_TIMEOUT_MS,
  createTitled,
  openBoard,
  seedAccount,
  statusOf,
  uniqueTitle,
  unlockIfAsked,
} from '../src/steps/board.js';

test.describe('List against the real server', () => {
  const harness = useBoard({ parts: ['api', 'web'], features: [], auth: 'no-login' });

  test('[web-487] [web-486] an old Closed or Backlog address opens List filtered, keeping its other parameters and no history entry', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    await openBoard(page, account);

    for (const [address, status] of [
      ['/closed', 'closed'],
      ['/backlog', 'proposals,backlog'],
    ] as const) {
      await page.goto(`${account.url}${address}?from=bookmark`);
      await unlockIfAsked(page, account.key.passphrase);
      await expect(page).toHaveURL((url) => url.pathname === '/list');
      const query = new URL(page.url()).searchParams;
      expect(query.get('status')).toBe(status);
      expect(query.get('from')).toBe('bookmark');
      await expect(page.getByRole('button', { name: /^all$/i })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      await page.goBack();
      await expect(page).toHaveURL((url) => url.pathname === '/');
    }
  });

  test('[web-471] [web-475] [web-476] the Closed filter holds through a task, Back and a reload, and Reopen returns the task to its status', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const title = uniqueTitle('closed');
    const id = await createTitled(account, title, { prompt: title, status: 'needs-me' });
    await account.user.ok('client.tasks.set-closed', { id, closed: true });

    await openBoard(page, account);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'List' })
      .click();
    const chip = page
      .getByRole('group', { name: 'Filters' })
      .getByRole('button', { name: /^closed/i });
    await chip.click();
    const rows = page.getByRole('list', { name: 'Closed' }).getByRole('listitem');
    const filtered = (url: URL): boolean =>
      url.pathname === '/list' && url.searchParams.get('status') === 'closed';
    await expect(page).toHaveURL(filtered);

    await rows.getByRole('link', { name: title }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    await page.goBack();
    await expect(page).toHaveURL(filtered);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');

    await page.reload();
    await unlockIfAsked(page, account.key.passphrase);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');

    await rows.filter({ hasText: title }).getByRole('button', { name: 'Reopen' }).click();
    await expect(rows.getByRole('status')).toContainText('reopened. It is in Needs me.', {
      timeout: UI_TIMEOUT_MS,
    });
    await expect
      .poll(async () => (await account.user.ok('client.tasks.get', { id })).task.closed, {
        timeout: UI_TIMEOUT_MS,
      })
      .toBe(false);
    expect(await statusOf(account, id)).toBe('needs-me');
  });
});
