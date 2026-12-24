import { expect, test, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import {
  PhoneWorld,
  chooseEpic,
  chooseProject,
  openScope,
  scopeMenu,
  scopePill,
  serve,
  unlock,
} from './world.js';

const PROJECT = '77777777-7777-4777-8777-777777777771';
const EPIC = '55555555-5555-4555-8555-555555555551';
const PROJECT_NAME = 'A project name of exactly forty letters!';
const EPIC_NAME = 'An epic name that is forty letters long!';

async function start(page: Page, width: number): Promise<void> {
  const world = new PhoneWorld();
  world.features = ['projects', 'epics', 'epics-without-task'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT, name: PROJECT_NAME, icon: '🌱', isDefault: false },
  ]);
  world.epicRows = [{ id: EPIC, projectId: PROJECT, name: EPIC_NAME, icon: null, closed: false }];
  await world.seed({
    id: 'one',
    title: 'Scoped chore',
    status: 'todo',
    overrides: { projectId: PROJECT, epicId: EPIC },
  });
  await page.setViewportSize({ width, height: 812 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function chooseBoth(page: Page): Promise<void> {
  await chooseProject(page, PROJECT_NAME);
  await chooseEpic(page, EPIC_NAME);
}

for (const width of [375, 768, 1280]) {
  test(`[web-550] at ${width} px a long project and epic shorten inside the pill and leave New task on the row`, async ({
    page,
  }) => {
    await start(page, width);
    await chooseBoth(page);

    const pill = scopePill(page);
    await expect(pill).toHaveAccessibleName(`Scope: ${PROJECT_NAME}, ${EPIC_NAME}`);
    const projectText = pill.locator('[data-level="project"] .rumo-scope-text');
    expect((await projectText.boundingBox())?.width).toBeGreaterThanOrEqual(10);
    const newTask = page.locator('header').getByRole('button', { name: 'New task' });
    const [pillBox, buttonBox] = await Promise.all([pill.boundingBox(), newTask.boundingBox()]);
    expect((pillBox?.x ?? 0) + (pillBox?.width ?? 0)).toBeLessThanOrEqual(buttonBox?.x ?? 0);
    expect((buttonBox?.x ?? 0) + (buttonBox?.width ?? 0)).toBeLessThanOrEqual(width);
    expect((await page.locator('header').boundingBox())?.height).toBeLessThan(70);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test('[web-553] at desktop width the keyboard walks the columns and Escape returns focus to the pill', async ({
  page,
}) => {
  await start(page, 1280);
  await chooseProject(page, PROJECT_NAME);
  await expect(scopePill(page)).toBeFocused();

  await page.keyboard.press('Enter');
  const menu = scopeMenu(page);
  await expect(menu.getByRole('button', { name: new RegExp(`^${PROJECT_NAME}`) })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(menu.getByRole('button', { name: 'All epics' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(scopePill(page)).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(scopePill(page)).toBeFocused();
});

test('[web-553] a press outside closes the menu without pulling focus back to the pill', async ({
  page,
}) => {
  await start(page, 1280);
  await openScope(page);
  await page.mouse.click(1200, 600);
  await expect(scopeMenu(page)).toHaveCount(0);
  await expect(scopePill(page)).not.toBeFocused();
});

test('[web-560] on a phone the sheet has 44 px rows and returns focus to the pill however it ends', async ({
  page,
}) => {
  await start(page, 375);
  const menu = await openScope(page);
  const rows = menu.locator('[data-scope-item]');
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await menu.getByRole('button', { name: 'Close dialog' }).click();
  await expect(menu).toHaveCount(0);
  await expect(scopePill(page)).toBeFocused();

  await chooseBoth(page);
  await expect(scopePill(page)).toBeFocused();
});

test('[web-556] the Account page takes no card styling from another screen', async ({ page }) => {
  await start(page, 375);
  await page.goto('/more');
  const heading = page.getByRole('heading', { level: 1, name: 'Account' });
  await expect(heading).toBeVisible();
  const border = await heading.evaluate(
    (element) => getComputedStyle(element.parentElement as Element).borderTopWidth,
  );
  expect(border).toBe('0px');
});
