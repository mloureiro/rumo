import { expect, test, type Locator, type Page } from '@playwright/test';

import { bindings, seal } from '@rumo/sealing';

import { OWNER_KEYS } from '../test/board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const PROJECT_LONG = '77777777-7777-4777-8777-777777777773';
const LONG_PROJECT = 'Quarterly capacity planning for the regional infrastructure migration';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no layout');
  return box;
}

async function boardWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    { id: PROJECT_LONG, name: LONG_PROJECT, icon: null, isDefault: false },
  ]);
  world.machines = [{ name: 'workstation-eu-west', clientStatus: 'current' }];
  const sealed = await seal(await OWNER_KEYS, bindings.pr('heavy'), 'https://example.test/pr/1');
  const pr = (id: string, state: 'open' | 'merged' | 'closed') => ({ id, pr: sealed, state });
  await world.seed({
    id: 'heavy',
    title: 'Heavy card',
    status: 'running',
    overrides: {
      projectId: PROJECT_LONG,
      machine: 'workstation-eu-west',
      lane: 'opus',
      lastActiveAt: new Date(Date.now() - 60_000).toISOString(),
      prs: [pr('pr1', 'open'), pr('pr2', 'merged'), pr('pr3', 'closed'), pr('pr4', 'open')],
    },
  });
  await world.seed({
    id: 'light',
    title: 'Light card',
    status: 'todo',
    overrides: { projectId: PROJECT_ALPHA },
  });
  return world;
}

async function openBoard(page: Page): Promise<void> {
  await serve(page.context(), await boardWorld());
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('link', { name: 'Heavy card' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Light card' })).toBeVisible();
}

function card(page: Page, title: string): Locator {
  return page.locator('article.rumo-card', { has: page.getByRole('link', { name: title }) });
}

test('[web-140] a heavy card keeps its time on the where line at the row end on a desktop @desktop', async ({
  page,
}) => {
  await openBoard(page);
  const row = card(page, 'Heavy card').locator('.rumo-card-meta');
  const name = row.locator('.rumo-card-name').first();
  await expect(name).toHaveText(LONG_PROJECT);
  const nameWidth = (await boxOf(name)).width;
  const nameScrollWidth = await name.evaluate((element) => element.scrollWidth);
  expect(nameWidth).toBeGreaterThan(0);
  expect(nameWidth).toBeLessThan(nameScrollWidth);
  const where = await boxOf(row.locator('.rumo-card-where'));
  const when = await boxOf(row.locator('.rumo-card-when'));
  const rowBox = await boxOf(row);

  expect(Math.abs(where.y + where.height / 2 - (when.y + when.height / 2))).toBeLessThan(4);
  expect(where.x + where.width).toBeLessThanOrEqual(when.x + 0.5);
  expect(Math.abs(when.x + when.width - (rowBox.x + rowBox.width))).toBeLessThan(1);
});

test.describe('at 768 by 900', () => {
  test.use({ viewport: { width: 768, height: 900 } });

  test('[web-140] a light and a heavy card put the time under the where group, at the row end @desktop', async ({
    page,
  }) => {
    await openBoard(page);
    for (const title of ['Light card', 'Heavy card']) {
      const row = card(page, title).locator('.rumo-card-meta');
      const cardBox = await boxOf(card(page, title));
      const where = await boxOf(row.locator('.rumo-card-where'));
      const when = await boxOf(row.locator('.rumo-card-when'));
      const rowBox = await boxOf(row);

      expect(where.y + where.height, title).toBeLessThanOrEqual(when.y + 0.5);
      expect(Math.abs(when.x + when.width - (rowBox.x + rowBox.width)), title).toBeLessThan(1);
      expect(where.x, title).toBeGreaterThanOrEqual(cardBox.x);
      expect(where.x + where.width, title).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    }
  });
});
