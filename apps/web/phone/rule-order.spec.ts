import { expect, test, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const RULES = ['^one', '^two', '^three'].map((pattern) => ({ pattern, labels: ['x'] }));

async function openTitles(page: Page): Promise<void> {
  const world = new PhoneWorld();
  world.features = [...world.features, 'title-rules'];
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.setDocument('titles', JSON.stringify({ version: 1, rules: RULES }), 2);
  await serve(page.context(), world);
  await page.goto('/settings/titles');
  await unlock(page);
  await expect(page.getByRole('textbox', { name: 'Pattern 1' })).toBeVisible();
}

test('[web-541] dragging a rule by its grip onto another changes the order @desktop', async ({
  page,
}) => {
  await openTitles(page);
  const grip = page.getByRole('button', { name: 'Reorder ^three' });
  await grip.scrollIntoViewIfNeeded();
  const from = await grip.boundingBox();
  const to = await page.getByRole('region', { name: 'Rule 1' }).boundingBox();
  if (from === null || to === null) throw new Error('no layout');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y - 20, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
  await page.mouse.up();

  await expect(page.getByRole('textbox', { name: 'Pattern 1' })).toHaveValue('^three');
  await expect(page.getByRole('button', { name: 'Save rules' })).toBeEnabled();
});

test('[web-541] a rule let go right behind its last move still lands there @desktop', async ({
  page,
}) => {
  await openTitles(page);
  const grip = page.getByRole('button', { name: 'Reorder ^three' });
  await grip.scrollIntoViewIfNeeded();
  const from = await grip.boundingBox();
  const to = await page.getByRole('region', { name: 'Rule 1' }).boundingBox();
  if (from === null || to === null) throw new Error('no layout');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y - 20, { steps: 4 });
  await expect(page.locator('.rumo-rule-lifted')).toBeVisible();

  // Both events are sent in one task, so nothing is rendered between the move and the release.
  await page.evaluate(
    (at) => {
      const init = { ...at, pointerId: 1, isPrimary: true, button: 0, bubbles: true };
      document.dispatchEvent(new PointerEvent('pointermove', { ...init, buttons: 1 }));
      document.dispatchEvent(new PointerEvent('pointerup', init));
    },
    { clientX: to.x + to.width / 2, clientY: to.y + to.height / 2 },
  );
  await page.mouse.up();

  await expect(page.getByRole('textbox', { name: 'Pattern 1' })).toHaveValue('^three');
});

test('[web-541] the grip and the menu of a rule are 44 px targets at 375', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openTitles(page);
  for (const name of ['Reorder ^two', 'Actions of ^two']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
});

for (const width of [375, 768]) {
  test(`[web-072] Ignore case answers a press over 44 px at ${width} @desktop`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openTitles(page);
    const box = page.getByRole('checkbox', { name: 'Ignore case 1' });
    const label = page.getByText('Ignore case').first();
    await label.scrollIntoViewIfNeeded();
    const bounds = await label.boundingBox();
    if (bounds === null) throw new Error('no layout');
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    await page.mouse.click(bounds.x + 10, bounds.y + 3);
    await expect(box).toBeChecked();
  });
}

test('[web-072] Save rules stays at the right of its line after an edit @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openTitles(page);
  const save = page.getByRole('button', { name: 'Save rules' });
  await expect(save).toBeVisible();
  const before = await save.boundingBox();
  await page.getByRole('textbox', { name: 'Pattern 1' }).fill('^changed');
  await expect(save).toBeEnabled();
  const after = await save.boundingBox();
  if (before === null || after === null) throw new Error('no layout');
  expect(after.x).toBeCloseTo(before.x, 0);
});
