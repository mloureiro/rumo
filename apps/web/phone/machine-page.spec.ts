import { expect, test, type Page } from '@playwright/test';

import { isoAt, minutes } from '../test/board-world.js';
import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

async function start(page: Page, world: PhoneWorld, path: string): Promise<void> {
  await serve(page.context(), world);
  await page.goto(path);
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

test.describe('the machine page at 768 px', () => {
  test.use({ viewport: { width: 768, height: 900 } });

  test('[web-135] the CLI label sits beside its value and the page does not scroll sideways @desktop', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
    world.machines = [
      {
        name: 'laptop',
        clientStatus: 'current',
        clientVersion: '0.4.2',
        lastSeenAt: isoAt(-minutes(1)),
      },
    ];
    await start(page, world, '/settings/machines/laptop');

    const status = page.getByRole('region', { name: 'Status' });
    const label = status.locator('dt', { hasText: /^CLI$/ });
    const value = label.locator('xpath=following-sibling::dd[1]');
    await expect(value).toContainText('Version 0.4.2');
    const labelBox = await label.boundingBox();
    const valueBox = await value.boundingBox();
    expect(Math.abs((valueBox?.y ?? Number.NaN) - (labelBox?.y ?? Number.NaN))).toBeLessThan(8);
    expect(valueBox?.x ?? 0).toBeGreaterThan((labelBox?.x ?? 0) + (labelBox?.width ?? 0) - 1);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
