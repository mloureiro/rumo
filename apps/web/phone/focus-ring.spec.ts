import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

async function start(page: Page, path: string): Promise<void> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await serve(page.context(), world);
  await page.goto(path);
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

const outline = (locator: Locator) =>
  locator.evaluate((node) => {
    const style = getComputedStyle(node);
    return { style: style.outlineStyle, color: style.outlineColor };
  });

const resolvedRingColour = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--rumo-focus-ring)';
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });

const matchesFocusVisible = (locator: Locator) =>
  locator.evaluate((node) => node.matches(':focus-visible'));

async function focusByScriptAfterKey(page: Page, control: Locator): Promise<void> {
  await page.keyboard.press('Tab');
  await control.focus();
}

test.describe('the focus ring', () => {
  for (const tag of ['', ' @desktop']) {
    test(`[web-340] a pointer press leaves a button and a pointer-opened dialog without a ring and a key opens it with the ring token${tag}`, async ({
      page,
    }) => {
      await start(page, '/settings/machines');
      const opener = page.getByRole('button', { name: 'Manage servers…' });
      await expect(opener).toBeVisible();

      const box = await opener.boundingBox();
      if (box === null) throw new Error('the opener has no box');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height + 40);
      await page.mouse.up();
      expect((await outline(opener)).style).toBe('none');

      await opener.click();
      const dialog = page.getByRole('dialog', { name: 'Servers' });
      const close = dialog.getByRole('button', { name: 'Close dialog' });
      await expect(close).toBeFocused();
      expect((await outline(close)).style).toBe('none');

      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      await focusByScriptAfterKey(page, opener);
      await page.keyboard.press('Enter');
      await expect(close).toBeFocused();
      expect(await matchesFocusVisible(close)).toBe(true);
      const ring = await outline(close);
      expect(ring.style).toBe('solid');
      expect(ring.color).toBe(await resolvedRingColour(page));
    });

    test(`[web-340] a switch reached by key draws the ring token on its track${tag}`, async ({
      page,
    }) => {
      await start(page, '/settings/notifications');
      const toggle = page.getByRole('switch').first();
      await expect(toggle).toBeEnabled();
      await focusByScriptAfterKey(page, toggle);
      await expect(toggle).toBeFocused();
      expect(await matchesFocusVisible(toggle)).toBe(true);
      const track = toggle.locator('xpath=following-sibling::*[1]');
      const ring = await outline(track);
      expect(ring.style).toBe('solid');
      expect(ring.color).toBe(await resolvedRingColour(page));
    });

    test(`[web-341] focus lands on the page start without an outline after Enter on a navigation link and after a click${tag}`, async ({
      page,
    }) => {
      await start(page, '/');
      const pageStart = page.locator('#page-start');
      const activeId = () => page.evaluate(() => document.activeElement?.id);

      await focusByScriptAfterKey(page, page.getByRole('link', { name: 'Backlog' }).first());
      await page.keyboard.press('Enter');
      await expect.poll(activeId).toBe('page-start');
      await expect(page).toHaveURL(/\/backlog$/);
      expect((await outline(pageStart)).style).toBe('none');

      await page.getByRole('link', { name: 'Board' }).first().click();
      await expect(page).toHaveURL((url) => url.pathname === '/');
      await expect.poll(activeId).toBe('page-start');
      expect((await outline(pageStart)).style).toBe('none');
    });
  }
});
