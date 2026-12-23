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
    id: 'asks',
    title: 'Asking card',
    status: 'needs-me',
    note: 'Should the importer keep the old identifiers when two of them collide across accounts, or renumber them all?',
    overrides: {
      projectId: PROJECT_LONG,
      priority: 'high',
      openQuestion: true,
      lastNote: {
        createdAt: new Date(Date.now() - 3_600_000).toISOString(),
        preview: null,
        author: 'agent',
        kind: 'question',
      },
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

async function zonesFit(page: Page): Promise<void> {
  const asking = card(page, 'Asking card');
  const cardBox = await boxOf(asking);
  const foot = asking.locator('.rumo-card-foot');
  const name = foot.locator('.rumo-card-name > span').first();
  await expect(name).toHaveText(LONG_PROJECT);
  expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  const footBox = await boxOf(foot);
  const age = await boxOf(foot.locator('.rumo-card-age'));
  expect(Math.abs(age.x + age.width - (footBox.x + footBox.width))).toBeLessThan(1);
  const why = asking.locator('.rumo-card-why-text');
  const lineHeight = await why.evaluate((element) =>
    parseFloat(getComputedStyle(element).lineHeight),
  );
  expect((await boxOf(why)).height).toBeLessThanOrEqual(2 * lineHeight + 1);
  for (const part of await asking.locator(':scope > :visible').all()) {
    const box = await boxOf(part);
    expect(box.x).toBeGreaterThanOrEqual(cardBox.x);
    expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  }
  const heavy = card(page, 'Heavy card');
  const title = await boxOf(heavy.locator('.rumo-card-title > a'));
  const prs = await boxOf(heavy.locator('.rumo-card-prs'));
  expect(title.x + title.width).toBeLessThanOrEqual(prs.x + 0.5);
  expect(Math.abs(title.y - prs.y)).toBeLessThan(8);
}

test('[web-125] a card keeps its three zones inside its width, names truncating, on a desktop @desktop', async ({
  page,
}) => {
  await openBoard(page);
  await zonesFit(page);
});

test.describe('at 768 by 900', () => {
  test.use({ viewport: { width: 768, height: 900 } });

  test('[web-125] the zones still fit in a narrow column @desktop', async ({ page }) => {
    await openBoard(page);
    await zonesFit(page);
  });
});

test('[web-125] the zones fit on a phone', async ({ page }) => {
  await openBoard(page);
  await zonesFit(page);
});
