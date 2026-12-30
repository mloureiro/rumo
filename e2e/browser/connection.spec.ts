import { expect, test } from '@playwright/test';

import { createTask } from '../src/fixtures/tasks.js';
import { useBoard } from '../src/harness/playwright.js';
import { startWorker } from '../src/steps/board.js';
import { cardOf, JOURNEY_NAMES, seedAccount, unlockIfAsked } from '../src/steps/keys.js';
import { NEW_TASK_FIELDS, newTaskDialog, pickPriority } from '../src/steps/new-task-dialog.js';

const BANNER = /is not answering\. Rumo retries on its own/i;
const WAITS_FOR_ANSWER = /is not answering\. Create task works again when it answers\./i;
const OUTAGE_BUDGET_MS = 30_000;

test.describe('connection check', () => {
  const harness = useBoard({ parts: ['api', 'cli', 'web'], features: [], auth: 'no-login' });

  test('[web-006] a stopped server shows the retrying banner, keeps the cards, and the banner clears once it answers again, and New task keeps what was typed until it can send it', async ({
    page,
  }) => {
    test.setTimeout(3 * OUTAGE_BUDGET_MS);
    const { board } = harness;
    const { user, key } = await seedAccount(board);
    const task = await createTask({ url: board.url }, user, key, {
      prompt: 'a card that stays while the server is away',
      title: 'Card that stays',
      status: 'todo',
    });

    await startWorker(board, { user, key, url: board.url }, { listen: false, grant: false });

    await page.goto(board.url);
    await unlockIfAsked(page, key.passphrase);
    await expect(page.getByText(task.title).first()).toBeVisible();
    await expect(page.getByText(BANNER)).toHaveCount(0);

    await page.getByRole('button', { name: JOURNEY_NAMES.newTask }).first().click();
    const dialog = newTaskDialog(page);
    const prompt = dialog.getByLabel(JOURNEY_NAMES.prompt);
    const title = dialog.getByLabel(NEW_TASK_FIELDS.title);
    const create = dialog.getByRole('button', { name: JOURNEY_NAMES.create });
    await prompt.fill('a prompt written before the server stopped');
    await title.fill('Written before the outage');
    await pickPriority(page, 'High');
    await expect(create).toBeEnabled();

    await board.api.stop();
    await expect(page.getByText(BANNER).first()).toBeVisible({ timeout: OUTAGE_BUDGET_MS });
    await expect(page.getByText(task.title).first()).toBeVisible();
    await expect(prompt).toHaveValue('a prompt written before the server stopped');
    await expect(title).toHaveValue('Written before the outage');
    await expect(dialog.getByRole('combobox', { name: /^priority:/i })).toHaveAccessibleName(
      'Priority: High',
    );
    await expect(create).toBeDisabled();
    await expect(dialog.getByText(WAITS_FOR_ANSWER)).toBeVisible();

    await board.api.restart();
    await expect(page.getByText(BANNER)).toHaveCount(0, { timeout: OUTAGE_BUDGET_MS });
    await expect(page.getByText(task.title).first()).toBeVisible();
    await create.click();
    await expect(dialog).toBeHidden();
    await expect(cardOf(page, 'Written before the outage')).toBeVisible();
    await expect(
      page.getByRole('article').filter({ hasText: 'Written before the outage' }),
    ).toHaveCount(1);
  });
});
