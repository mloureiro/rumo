import { expect, test } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

test('[web-029] dragging a card onto Done at 1280 does not scroll the page sideways and the drop lands @desktop', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
  await world.seed({ id: 'n1', title: 'Needs a look', status: 'needs-me' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('link', { name: 'Mover' })).toBeVisible();

  const card = page.getByRole('link', { name: 'Mover' });
  const done = page.getByRole('region', { name: /^Done/ });
  const from = await card.boundingBox();
  const to = await done.boundingBox();
  if (from === null || to === null) throw new Error('no layout');
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 20 });
  await expect(page.getByText('Done · Newest first: it lands on top')).toBeVisible();
  const lifted = page.locator('article[data-lifted="true"]');
  await expect(lifted).toHaveCount(1);
  expect(await lifted.evaluate((element) => element.closest('.rumo-board') === null)).toBe(true);
  const scrolled = await page.evaluate(() => window.scrollX);
  expect(scrolled).toBe(0);
  await page.mouse.up();

  await expect(done.getByRole('link', { name: 'Mover' })).toBeVisible();
});

test('[web-570] the grip menu of a card in mid-screen stays between the header and the bar', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  for (let index = 0; index < 12; index += 1) {
    await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
  }
  await page.setViewportSize({ width: 375, height: 760 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  const grip = page.getByRole('button', { name: 'Move Queued 5', exact: true });
  await grip.evaluate((button) => button.scrollIntoView({ block: 'center' }));

  await grip.click();

  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const header = (await page.locator('.rumo-header').boundingBox())!;
  const bar = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
  await expect
    .poll(async () => {
      const box = (await menu.boundingBox())!;
      return box.y >= header.y + header.height && box.y + box.height <= bar.y;
    })
    .toBe(true);
  const last = menu.getByRole('menuitem').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});
