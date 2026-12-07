import { expect, test, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const TOUCH_TARGET = 43.5;

async function start(page: Page, world: PhoneWorld, path: string): Promise<void> {
  await serve(page.context(), world);
  await page.goto(path);
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function worldWithFeed(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  world.feedMachines.push({
    name: 'laptop',
    requests: [],
    text: JSON.stringify({
      feeds: [
        {
          id: 'feed-1',
          name: 'github-issues',
          status: 'idle',
          paused: false,
          integration: 'tools:github',
          action: 'open-issues',
          everyMs: 600_000,
          last: null,
          history: [],
        },
      ],
    }),
  });
  return world;
}

async function heightOf(locator: ReturnType<Page['locator']>): Promise<number> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  return box?.height ?? 0;
}

test.describe('a feed row below the desktop tier', () => {
  test.describe('at 768 px', () => {
    test.use({ viewport: { width: 768, height: 900 } });

    test('[web-134] the feed row controls are touch-sized and the page does not scroll sideways @desktop', async ({
      page,
    }) => {
      await start(page, await worldWithFeed(), '/automation?machine=laptop');

      expect(
        await heightOf(page.getByRole('button', { name: 'Show runs of github-issues' })),
      ).toBeGreaterThan(TOUCH_TARGET);
      expect(
        await heightOf(page.getByRole('button', { name: 'Pause', exact: true }).last()),
      ).toBeGreaterThan(TOUCH_TARGET);
      expect(await heightOf(page.getByRole('button', { name: 'Run now' }))).toBeGreaterThan(
        TOUCH_TARGET,
      );

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });

  test('[web-134] the items of the feed actions menu are touch-sized', async ({ page }) => {
    await start(page, await worldWithFeed(), '/automation?machine=laptop');

    await page.getByRole('button', { name: 'Actions of github-issues' }).click();
    const items = page.getByRole('menuitem');
    await expect(items).toHaveCount(2);
    for (const item of await items.all()) {
      expect(await heightOf(item)).toBeGreaterThan(TOUCH_TARGET);
    }
  });
});
