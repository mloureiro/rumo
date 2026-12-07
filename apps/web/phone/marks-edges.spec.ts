import { expect, test, type Locator, type Page } from '@playwright/test';

import { PhoneWorld, serve, unlock } from './world.js';

type Property = 'color' | 'backgroundColor' | 'borderTopColor' | 'boxShadow' | 'pointerEvents';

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

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme });
    });

    test('[web-137] a quiet button is drawn in the accent text and hovers on the raised accent tint @desktop', async ({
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

    test('[web-138] a menu carries the float edge and the float shadow @desktop', async ({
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

    test('[web-138] the New task dialog carries the float edge and the float shadow @desktop', async ({
      page,
    }) => {
      await start(page, new PhoneWorld());
      await page.locator('header').getByRole('button', { name: 'New task' }).click();
      const dialog = page.getByRole('dialog', { name: 'New task' });
      await expect(dialog).toBeVisible();
      expect(await computed(dialog, 'borderTopColor')).toBe(
        await tokenValue(page, 'borderTopColor', 'var(--rumo-border-float)'),
      );
      expect(await computed(dialog, 'boxShadow')).toBe(
        await tokenValue(page, 'boxShadow', 'var(--rumo-shadow-float)'),
      );
      expect(await computed(dialog, 'pointerEvents')).toBe('auto');
    });

    test('[web-139] the Waiting column is outlined in its own step @desktop', async ({ page }) => {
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
  });
}
