import { expect, test, type Locator, type Page } from '@playwright/test';

import { PhoneWorld, serve, unlock } from './world.js';

type Property =
  'color' | 'backgroundColor' | 'borderTopColor' | 'borderTopWidth' | 'boxShadow' | 'pointerEvents';

async function tokenValue(page: Page, property: Property, value: string): Promise<string> {
  return page.evaluate(
    ([name, css]) => {
      const probe = document.createElement('span');
      probe.style.setProperty(name, css);
      document.body.append(probe);
      const resolved = getComputedStyle(probe).getPropertyValue(name);
      probe.remove();
      return resolved;
    },
    [property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), value] as const,
  );
}

async function computed(locator: Locator, property: Property): Promise<string> {
  return locator.evaluate(
    (element, name) =>
      getComputedStyle(element).getPropertyValue(
        name.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`),
      ),
    property,
  );
}

async function start(page: Page, world: PhoneWorld): Promise<void> {
  await serve(page.context(), world);
  await page.goto('/');
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('banner').first().getByRole('link', { name: 'Settings' }).click();
  const nav = page.getByRole('navigation', { name: 'Settings' });
  await expect(nav).toBeVisible();
  return nav;
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme });
    });

    test('[web-122] a quiet button is drawn in the accent text and hovers on the raised accent tint @desktop', async ({
      page,
    }) => {
      await serve(page.context(), new PhoneWorld());
      await page.goto('/');
      const button = page.getByRole('button', { name: 'Use a recovery key instead' });
      await expect(button).toBeVisible();
      const label = button.locator('.mantine-Button-label');
      expect(await computed(label, 'color')).toBe(
        await tokenValue(page, 'color', 'var(--rumo-accent-text)'),
      );
      await button.hover();
      const hover = await tokenValue(page, 'backgroundColor', 'var(--rumo-accent-subtle-raised)');
      await expect.poll(() => computed(button, 'backgroundColor')).toBe(hover);
    });

    test('[web-123] a menu carries the float edge and the float shadow @desktop', async ({
      page,
    }) => {
      await start(page, new PhoneWorld());
      await page.getByRole('button', { name: 'Account', exact: true }).click();
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      expect(await computed(menu, 'borderTopColor')).toBe(
        await tokenValue(page, 'borderTopColor', 'var(--rumo-border-float)'),
      );
      expect(await computed(menu, 'boxShadow')).toBe(
        await tokenValue(page, 'boxShadow', 'var(--rumo-shadow-float)'),
      );
    });

    test('[web-123] the New task dialog carries the float edge and the float shadow @desktop', async ({
      page,
    }) => {
      await start(page, new PhoneWorld());
      await page.locator('header').getByRole('button', { name: 'New task' }).click();
      const dialog = page.getByRole('dialog', { name: 'New task' });
      await expect(dialog).toBeVisible();
      expect(await computed(dialog, 'boxShadow')).toBe(
        await tokenValue(
          page,
          'boxShadow',
          '0 0 0 1px var(--rumo-border-float), var(--rumo-shadow-float)',
        ),
      );
      expect(await computed(dialog, 'borderTopWidth')).toBe('0px');
      expect(await computed(dialog, 'pointerEvents')).toBe('auto');
    });

    test('[web-117] the Machines count is muted text with a triangle, not a pill @desktop', async ({
      page,
    }) => {
      const world = new PhoneWorld();
      world.machines = [{ name: 'old-box', clientStatus: 'outdated' }];
      await start(page, world);
      const nav = await openSettings(page);
      await nav.getByRole('link', { name: /^Account\b/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
      const link = nav.getByRole('link', { name: /^Machines\b/ });
      const count = link.locator('span[aria-hidden="true"]').filter({ hasText: /^1$/ });
      await expect(count).toBeVisible();
      const muted = await tokenValue(page, 'color', 'var(--rumo-text-muted)');
      expect(await computed(count, 'color')).toBe(muted);
      expect(await computed(count.locator('svg'), 'color')).toBe(muted);
      expect(await computed(count, 'backgroundColor')).toBe(
        await tokenValue(page, 'backgroundColor', 'transparent'),
      );
    });
  });
}

test('[web-124] the Waiting column is outlined in its own step in dark @desktop', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const world = new PhoneWorld();
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: 'task-wait', title: 'Wait for it', status: 'waiting' });
  await start(page, world);
  const column = page.getByRole('region', { name: /^Waiting\b/ });
  await expect(column).toBeVisible();
  expect(await computed(column, 'borderTopColor')).toBe(
    await tokenValue(page, 'borderTopColor', 'var(--rumo-status-waiting-border)'),
  );
});

test('[web-076] Copy for a bug report ends where the Versions table ends @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await start(page, new PhoneWorld());
  const nav = await openSettings(page);
  await nav.getByRole('link', { name: /^Versions\b/ }).click();
  const button = page.getByRole('button', { name: 'Copy for a bug report' });
  const table = page
    .getByRole('table', { name: 'Versions' })
    .locator('xpath=ancestor::div[contains(@class, "mantine-Paper-root")]');
  await expect(button).toBeVisible();
  const right = async (locator: Locator): Promise<number> =>
    locator.evaluate((element) => element.getBoundingClientRect().right);
  expect(Math.abs((await right(button)) - (await right(table)))).toBeLessThanOrEqual(1);
});
