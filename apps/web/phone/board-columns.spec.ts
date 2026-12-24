import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

async function open(page: Page): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.seed({ id: 'parked', title: 'Parked task', status: 'backlog' });
  for (let index = 0; index < 30; index += 1) {
    await world.seed({ id: `queued-${index}`, title: `Queued task ${index}`, status: 'todo' });
  }
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('link', { name: 'Parked task' })).toBeVisible();
  return world;
}

const headOf = (page: Page, column: string): Locator =>
  page.locator(`.rumo-col[data-column="${column}"] .rumo-col-head`);

const xOf = async (locator: Locator): Promise<number> => (await locator.boundingBox())?.x ?? -1;

const widthOf = async (locator: Locator): Promise<number> =>
  (await locator.boundingBox())?.width ?? -1;

test('[web-499] the board scrolls as one and the column names stay in view @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page);
  const head = headOf(page, 'todo');
  const before = (await head.boundingBox())?.y ?? -1;

  await page.getByRole('link', { name: 'Queued task 0', exact: true }).scrollIntoViewIfNeeded();
  await page.getByRole('link', { name: 'Queued task 29', exact: true }).scrollIntoViewIfNeeded();

  await expect(head).toBeInViewport({ ratio: 1 });
  expect((await head.boundingBox())?.y ?? -1).toBeLessThan(before);
  const scrolling = await page
    .locator('.rumo-col-body')
    .evaluateAll((bodies) => bodies.filter((body) => body.scrollHeight > body.clientHeight + 1));
  expect(scrolling).toHaveLength(0);
});

test('[web-499] on a phone the section name stays under the header while its cards scroll', async ({
  page,
}) => {
  await open(page);

  await page.getByRole('link', { name: 'Queued task 25', exact: true }).evaluate((link) => {
    link.scrollIntoView({ block: 'center' });
  });

  await expect(headOf(page, 'todo')).toBeInViewport({ ratio: 1 });
  const header = await page.locator('.rumo-header').boundingBox();
  const head = await headOf(page, 'todo').boundingBox();
  expect(Math.abs((head?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0)))).toBeLessThan(2);
});

for (const way of ['pointer', 'keyboard'] as const) {
  test(`[web-500] a half-hidden column widens over its neighbour for the ${way} and the neighbour keeps its box @desktop`, async ({
    page,
    browserName,
  }) => {
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width: 1280, height: 700 });
    await open(page);
    const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
    const neighbour = page.locator('.rumo-col[data-column="todo"]');
    const narrow = await widthOf(box);
    const neighbourX = await xOf(neighbour);
    const neighbourWidth = await widthOf(neighbour);

    if (way === 'pointer') await box.hover();
    else {
      await page.getByRole('link', { name: 'Parked task' }).focus();
      await page.keyboard.press(`Shift+${tab}`);
      await page.keyboard.press(tab);
    }

    await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 100);
    expect(await xOf(neighbour)).toBe(neighbourX);
    expect(await widthOf(neighbour)).toBe(neighbourWidth);
  });
}

test('[web-500] a card dropped on the widened column does not land in the column under it @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const world = await open(page);
  const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
  const narrow = await widthOf(box);
  const card = await page.locator('article', { hasText: 'Queued task 1' }).first().boundingBox();
  const column = await box.boundingBox();
  if (card === null || column === null) throw new Error('the board is not laid out');

  await page.mouse.move(card.x + 40, card.y + 20);
  await page.mouse.down();
  await page.mouse.move(column.x + column.width / 2, column.y + 60, { steps: 10 });
  await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 130);
  await page.mouse.move(column.x + column.width + 60, column.y + 60, { steps: 5 });
  await page.mouse.up();

  await expect.poll(() => widthOf(box)).toBeLessThan(narrow + 1);
  expect(world.moves).toHaveLength(0);
});
