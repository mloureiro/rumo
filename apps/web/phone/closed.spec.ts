import { expect, test, type Page } from '@playwright/test';

import { PhoneWorld, serve, unlock } from './world.js';

interface Type {
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly lineHeight: string;
}

async function headingType(page: Page): Promise<Type> {
  return page.getByRole('heading', { level: 1 }).evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
    };
  });
}

async function titleLevel(page: Page): Promise<Type> {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.fontSize = 'var(--rumo-text-title)';
    probe.style.lineHeight = 'var(--rumo-text-title-line)';
    probe.style.fontWeight = '600';
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const resolved = {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
    };
    probe.remove();
    return resolved;
  });
}

test.describe('page headings', () => {
  test('[web-120] page headings take the Title size', async ({ page }) => {
    const world = new PhoneWorld('none');
    await serve(page.context(), world);
    await page.goto('/');
    const handoff = page.getByRole('button', { name: /^sign in with your browser$/i });
    await expect(handoff).toBeVisible();
    const title = await titleLevel(page);
    await expect.poll(() => headingType(page)).toEqual(title);

    await handoff.click();
    world.approve();
    await expect(page.getByLabel(/passphrase/i)).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => headingType(page)).toEqual(title);

    await unlock(page);
    await expect(page.getByLabel(/passphrase/i)).toBeHidden();

    for (const [path, name] of [
      ['/closed', 'Closed'],
      ['/no-such-page', 'Page not found'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      await expect.poll(() => headingType(page)).toEqual(title);
    }
  });
});
