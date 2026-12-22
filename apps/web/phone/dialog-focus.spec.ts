import { createClientEpicRoute, createClientProjectRoute } from '@rumo/contract';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

async function start(page: Page, path: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  await world.seed({ id: 't1', title: 'A task', status: 'todo' });
  await serve(page.context(), world);
  await page.goto(path);
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function refuse(page: Page, path: string): Promise<void> {
  await page.context().route(`**${path}`, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'internal', message: 'The server failed.' } }),
    }),
  );
}

async function opened(page: Page, name: 'New project' | 'New epic'): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  return dialog;
}

async function openFromHeader(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Project: / }).click();
  await page.getByRole('menuitem', { name: 'New project…' }).click();
  return opened(page, 'New project');
}

async function endEveryWay(
  page: Page,
  open: () => Promise<Locator>,
  opener: Locator,
): Promise<void> {
  const ends = [
    async () => page.keyboard.press('Escape'),
    async (dialog: Locator) => dialog.locator('.mantine-Modal-close').click(),
    async () => {
      await page.keyboard.type('Charlie');
      await page.keyboard.press('Enter');
    },
  ];
  for (const end of ends) {
    const dialog = await open();
    await end(dialog);
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  }
}

test.describe('New project returns focus', () => {
  test('[web-450] from the header, Escape, the close button and a create each return focus to the project pill @desktop', async ({
    page,
  }) => {
    await start(page, '/', 1280);
    await endEveryWay(
      page,
      () => openFromHeader(page),
      page.getByRole('button', { name: /^Project: / }),
    );
  });

  test('[web-450] from Settings, Escape, the close button and a create each return focus to New project @desktop', async ({
    page,
  }) => {
    await start(page, '/settings/projects', 1280);
    const opener = page.getByRole('button', { name: 'New project' });
    await endEveryWay(
      page,
      async () => {
        await opener.click();
        return opened(page, 'New project');
      },
      opener,
    );
  });
});

async function expectLevelThroughRefusal(page: Page, dialog: Locator): Promise<void> {
  const offsets = () =>
    dialog.evaluate((node) => {
      const icon = node.querySelector('.rumo-new-task-icon')?.getBoundingClientRect();
      const input = node.querySelector('input')?.getBoundingClientRect();
      if (icon === undefined || input === undefined) return null;
      return Math.max(Math.abs(icon.top - input.top), Math.abs(icon.bottom - input.bottom));
    });
  await expect.poll(offsets).toBeLessThanOrEqual(1);
  await page.keyboard.type('Charlie');
  await page.keyboard.press('Enter');
  await expect(dialog.locator('.mantine-InputWrapper-error')).toBeVisible();
  await expect.poll(offsets).toBeLessThanOrEqual(1);
}

test.describe('the icon stays beside Name', () => {
  test('[web-451] at 375 px New project keeps the icon level with Name when a failure shows under it', async ({
    page,
  }) => {
    await start(page, '/', 375);
    await refuse(page, createClientProjectRoute.path);
    await expectLevelThroughRefusal(page, await openFromHeader(page));
  });

  test('[web-451] at desktop width New epic keeps the icon level with Name when a failure shows under it @desktop', async ({
    page,
  }) => {
    await start(page, '/', 1280);
    await refuse(page, createClientEpicRoute.path);
    await page.getByRole('button', { name: /^Project: / }).click();
    await page.getByRole('menuitem', { name: /^Alpha/ }).click();
    await page.getByRole('button', { name: /^Epic: / }).click();
    await page.getByRole('menuitem', { name: 'New epic…' }).click();
    await expectLevelThroughRefusal(page, await opened(page, 'New epic'));
  });
});

async function openPicker(page: Page, button: Locator): Promise<Locator> {
  await button.click();
  const search = page.getByRole('textbox', { name: 'Search icons' });
  await expect(search).toBeVisible();
  await expect(page.locator('.mantine-Popover-dropdown :focus')).toHaveCount(1);
  return search;
}

test.describe('the icon picker returns focus', () => {
  test('[web-452] in New project, Escape closes only the picker, and Escape, a choice and a second press each focus its button @desktop', async ({
    page,
  }) => {
    await start(page, '/', 1280);
    const dialog = await openFromHeader(page);
    const button = dialog.locator('.rumo-new-task-icon');

    let search = await openPicker(page, button);
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(button).toBeFocused();

    search = await openPicker(page, button);
    await page.getByRole('textbox', { name: 'Other emoji' }).fill('🌱');
    await page.keyboard.press('Enter');
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();

    search = await openPicker(page, button);
    await button.click();
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('[web-452] on a task page, outside any dialog, Escape focuses the picker button @desktop', async ({
    page,
  }) => {
    await start(page, '/tasks/t1', 1280);
    const button = page.locator('.rumo-new-task-icon').first();
    const search = await openPicker(page, button);
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();
  });
});
