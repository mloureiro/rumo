import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const FIELDS = 'input:not([type="radio"], [type="checkbox"], [type="hidden"]), textarea, select';

async function start(page: Page, path: string, world = new PhoneWorld()): Promise<void> {
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await serve(page.context(), world);
  await page.goto(path);
  await unlock(page);
}

const sizesIn = (scope: Locator): Promise<number[]> =>
  scope
    .locator(FIELDS)
    .filter({ visible: true })
    .evaluateAll((fields) =>
      fields.map((field) => Number.parseFloat(getComputedStyle(field).fontSize)),
    );

async function openNewTask(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'New task' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog.getByRole('textbox', { name: 'Prompt' })).toBeVisible();
  return dialog;
}

async function encryptionForm(page: Page): Promise<Locator> {
  const form = page.getByRole('form', { name: 'Encryption' });
  await expect(form.getByLabel('Current passphrase')).toBeVisible();
  return form;
}

async function expectAtLeast16(scope: Locator): Promise<void> {
  const sizes = await sizesIn(scope);
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(16);
}

test.describe('text fields', () => {
  test('[web-536] every text field of New task and of a settings form is at least 16 px at 375', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await start(page, '/settings/encryption');
    await expectAtLeast16(await encryptionForm(page));
    await page.goto('/');
    await expectAtLeast16(await openNewTask(page));
  });

  test('[web-536] the reply box of a task is at least 16 px at 375', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const world = new PhoneWorld();
    await world.seed({ id: 'reply', title: 'Waits for a reply', status: 'needs-me' });
    await start(page, '/tasks/reply', world);
    const reply = page.getByRole('textbox', { name: 'Reply' });
    await expect(reply).toBeVisible();
    expect(
      await reply.evaluate((field) => Number.parseFloat(getComputedStyle(field).fontSize)),
    ).toBeGreaterThanOrEqual(16);
  });

  test('[web-536] a desktop keeps the smaller size of its text fields @desktop', async ({
    page,
  }) => {
    await start(page, '/settings/encryption');
    const sizes = await sizesIn(await encryptionForm(page));
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) expect(size).toBeLessThan(16);
  });
});
