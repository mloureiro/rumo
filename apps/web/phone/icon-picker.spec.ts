import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

async function start(page: Page, width: number, height: number, path = '/'): Promise<void> {
  await page.setViewportSize({ width, height });
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  await serve(page.context(), world);
  await page.goto(path);
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function openNewProject(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Project: / }).click();
  await page.getByRole('menuitem', { name: 'New project…' }).click();
  return page.getByRole('dialog', { name: 'New project' });
}

async function openNewEpic(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Project: / }).click();
  await page.getByRole('menuitem', { name: /^Alpha/ }).click();
  await page.getByRole('button', { name: /^Epic: / }).click();
  await page.getByRole('menuitem', { name: 'New epic…' }).click();
  return page.getByRole('dialog', { name: 'New epic' });
}

async function openPicker(dialog: Locator): Promise<Locator> {
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await dialog.locator('.rumo-new-task-title > .rumo-new-task-icon').click();
  const picker = dialog.locator('.mantine-Popover-dropdown');
  await expect(picker.getByRole('textbox', { name: 'Search icons' })).toBeVisible();
  return picker;
}

const belowScreen = (picker: Locator): Promise<number> =>
  picker.evaluate((node) => Math.round(node.getBoundingClientRect().bottom - window.innerHeight));

for (const [name, open] of [
  ['New project', openNewProject],
  ['New epic', openNewEpic],
] as const) {
  test(`[web-453] at 375 × 812 ${name} shows the whole icon picker without scrolling it`, async ({
    page,
  }) => {
    await start(page, 375, 812);
    const picker = await openPicker(await open(page));

    await expect.poll(() => belowScreen(picker)).toBeLessThanOrEqual(0);
    await expect
      .poll(() => picker.evaluate((node) => node.scrollHeight - node.clientHeight))
      .toBe(0);
    await expect
      .poll(() =>
        picker
          .getByRole('group', { name: 'Emoji' })
          .evaluate((grid) => grid.scrollHeight - grid.clientHeight),
      )
      .toBe(0);
    await expect(picker.getByRole('button', { name: 'No icon' })).toBeInViewport({ ratio: 1 });
  });
}

test('[web-453] at 320 × 568 New task keeps the icon picker on screen, two icon rows high, and scrolls it to No icon', async ({
  page,
}) => {
  await start(page, 320, 568);
  await page.getByRole('button', { name: 'New task' }).click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  const button = dialog.locator('.rumo-new-task-title > .rumo-new-task-icon');
  let picker = await openPicker(dialog);
  await picker.getByRole('group', { name: 'Emoji' }).getByRole('button').first().click();
  await expect(picker).toBeHidden();

  picker = await openPicker(dialog);

  await expect.poll(() => belowScreen(picker)).toBeLessThanOrEqual(0);
  const rows = await picker.getByRole('group', { name: 'Emoji' }).evaluate((grid) => {
    const tile = grid.querySelector('button')?.getBoundingClientRect().height ?? 0;
    return grid.getBoundingClientRect().height / tile;
  });
  expect(rows).toBeGreaterThanOrEqual(2);
  // A programmatic scroll also moves an `overflow: hidden` box, so the click alone proves nothing.
  expect(await picker.evaluate((node) => getComputedStyle(node).overflowY)).toBe('auto');
  const spaceUnderNoIcon = await picker.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    const last = [...node.querySelectorAll('button')].at(-1)?.getBoundingClientRect();
    return node.getBoundingClientRect().bottom - (last?.bottom ?? 0);
  });
  expect(spaceUnderNoIcon).toBeGreaterThanOrEqual(4);
  await picker.getByRole('button', { name: 'No icon' }).click();
  await expect(picker).toBeHidden();
  await expect(button).toHaveAccessibleName('Add a task icon');
});

test('[web-453] at 375 × 667 the icon picker on a page ends above the bottom bar', async ({
  page,
}) => {
  await start(page, 375, 667, '/settings/projects');
  await page.locator('.rumo-project-glyph .rumo-new-task-icon').first().click();
  const picker = page.locator('.mantine-Popover-dropdown:has(.rumo-icon-choices)');
  await expect(picker.getByRole('textbox', { name: 'Search icons' })).toBeVisible();
  const bar = page.locator('.rumo-phone-nav');

  await expect
    .poll(async () => {
      const [box, edge] = await Promise.all([picker.boundingBox(), bar.boundingBox()]);
      return (box?.y ?? 0) + (box?.height ?? 0) - (edge?.y ?? 0);
    })
    .toBeLessThanOrEqual(0);
});
