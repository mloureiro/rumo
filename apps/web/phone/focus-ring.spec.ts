import { bindings, seal } from '@rumo/sealing';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { OWNER_KEYS } from '../test/board-world.js';
import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, openServers, serve, unlock } from './world.js';

async function start(
  page: Page,
  path: string,
  seeded?: (world: PhoneWorld) => Promise<void>,
): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.seed({ id: 'reply', title: 'Waits for a reply', status: 'needs-me' });
  await world.seedNotes('reply', [{ id: 'n1', author: 'agent', body: 'A note' }]);
  await seeded?.(world);
  await serve(page.context(), world);
  await page.goto(path);
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
  return world;
}

async function seedMerged(world: PhoneWorld): Promise<void> {
  const sealed = await seal(await OWNER_KEYS, bindings.pr('merged'), 'https://example.test/pr/1');
  await world.seed({
    id: 'merged',
    title: 'Merged one',
    status: 'needs-me',
    overrides: { prs: [{ id: 'pr', pr: sealed, state: 'merged' }] },
  });
}

const activeIsNeedsMeHead = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    return (
      active?.classList.contains('rumo-col-head') === true &&
      active.closest('[data-column="needs-me"]') !== null
    );
  });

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

function ringClippedPx(node: Element | null): number {
  if (node === null) return 0;
  const style = getComputedStyle(node);
  const reach = Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
  const rect = node.getBoundingClientRect();
  let clipped = Math.max(
    0 - (rect.left - reach),
    0 - (rect.top - reach),
    rect.right + reach - document.documentElement.clientWidth,
    rect.bottom + reach - window.innerHeight,
  );
  for (
    let ancestor = node.parentElement;
    ancestor !== null && ancestor !== document.documentElement;
    ancestor = ancestor.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(ancestor);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const box = ancestor.getBoundingClientRect();
    const left = box.left + ancestor.clientLeft;
    const top = box.top + ancestor.clientTop;
    clipped = Math.max(
      clipped,
      left - (rect.left - reach),
      top - (rect.top - reach),
      rect.right + reach - (left + ancestor.clientWidth),
      rect.bottom + reach - (top + ancestor.clientHeight),
    );
  }
  return clipped;
}

const clippedRingPx = (locator: Locator) => locator.evaluate(ringClippedPx);

async function focusByScriptAfterKey(page: Page, control: Locator): Promise<void> {
  await page.keyboard.press('Tab');
  await control.focus();
}

test.describe('the focus ring', () => {
  for (const tag of ['', ' @desktop']) {
    test(`[web-340] a pointer press leaves a button and a pointer-opened dialog without a ring and a key opens it with the ring token${tag}`, async ({
      page,
    }) => {
      const world = new PhoneWorld();
      await serve(page.context(), world);
      await page.goto('/settings/machines');
      const opener = page.getByRole('button', { name: 'Servers…' });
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

    test(`[web-349] a switch reached by key draws the ring token on its track${tag}`, async ({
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

    test(`[web-349] the kind of icon control draws the ring token on the focused label${tag}`, async ({
      page,
    }) => {
      await start(page, '/tasks/reply');
      await page.getByRole('button', { name: /task icon/i }).click();
      const radio = page.getByRole('radio', { name: /^Emoji/ });
      await expect(radio).toBeAttached();
      // Mantine's focus trap focuses its data-autofocus element from two zero-delay timers after the dropdown mounts; wait for both before moving focus
      const trapTarget = page.locator(
        '.rumo-icon-choices[data-autofocus], .rumo-icon-choices [data-autofocus]',
      );
      await expect(trapTarget).toBeFocused();
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(
              () => requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              0,
            );
          }),
      );
      await expect(trapTarget).toBeFocused();
      await focusByScriptAfterKey(page, radio);
      expect(await matchesFocusVisible(radio)).toBe(true);
      const ring = await outline(radio.locator('xpath=following-sibling::label[1]'));
      expect(ring.style).toBe('solid');
      expect(ring.color).toBe(await resolvedRingColour(page));
    });

    test(`[web-350] the reply box ring sits inside the clipping panel${tag}`, async ({ page }) => {
      await start(page, '/tasks/reply');
      const reply = page.getByRole('textbox', { name: 'Reply' });
      await expect(reply).toBeVisible();
      await focusByScriptAfterKey(page, reply);
      expect(await matchesFocusVisible(reply)).toBe(true);
      expect(await clippedRingPx(reply)).toBeLessThanOrEqual(0);
    });

    test(`[web-350] a Settings index row ring sits inside its group${tag}`, async ({ page }) => {
      if (tag !== '') await page.setViewportSize({ width: 768, height: 1024 });
      await start(page, '/settings');
      const row = page.locator('a.rumo-settings-row').first();
      await expect(row).toBeVisible();
      await focusByScriptAfterKey(page, row);
      expect(await matchesFocusVisible(row)).toBe(true);
      expect(await clippedRingPx(row)).toBeLessThanOrEqual(0);
    });

    test(`[web-350] walking New task with the keyboard never cuts a ring at the bottom of the fields${tag}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width: tag === '' ? 375 : 768, height: 560 });
      await start(page, '/');
      await page.locator('header').getByRole('button', { name: 'New task' }).click();
      const dialog = page.getByRole('dialog', { name: 'New task' });
      await dialog.getByRole('button', { name: /more options/i }).click();
      const fields = await dialog.locator('.rumo-new-task-fields').elementHandle();
      const key = info.project.name.startsWith('webkit') ? 'Alt+Tab' : 'Tab';
      const stops: number[] = [];
      for (let step = 0; step < 40; step += 1) {
        await page.keyboard.press(key);
        const focused = await page.evaluateHandle(() => document.activeElement);
        const cut = await focused.evaluate((node, container) => {
          if (!(node instanceof HTMLButtonElement) || container?.contains(node) !== true)
            return null;
          const style = getComputedStyle(node);
          const area = container.getBoundingClientRect();
          const box = node.getBoundingClientRect();
          const bottom = area.top + container.clientHeight;
          if (box.top < area.top || box.bottom > bottom) return null;
          const reach =
            Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
          return box.bottom + reach - bottom;
        }, fields);
        if (cut !== null) stops.push(cut);
      }
      expect(stops.length).toBeGreaterThan(1);
      expect(Math.max(...stops)).toBeLessThanOrEqual(0);
    });

    if (tag !== '')
      test(`[web-350] each header navigation link draws a whole ring inside the viewport${tag}`, async ({
        page,
      }) => {
        await start(page, '/');
        const links = page.locator('a.rumo-nav-link');
        await expect(links).toHaveCount(3);
        for (const link of await links.all()) {
          await focusByScriptAfterKey(page, link);
          expect(await matchesFocusVisible(link)).toBe(true);
          expect(await clippedRingPx(link)).toBeLessThanOrEqual(0);
        }
      });
    else
      test(`[web-350] each bottom bar item draws a whole ring inside the viewport`, async ({
        page,
      }) => {
        await start(page, '/');
        const items = page.locator('a.rumo-phone-nav-link');
        await expect(items).toHaveCount(4);
        for (const item of await items.all()) {
          await focusByScriptAfterKey(page, item);
          expect(await matchesFocusVisible(item)).toBe(true);
          expect(await clippedRingPx(item)).toBeLessThanOrEqual(0);
        }
      });

    test(`[web-342] Enter on Move merged to Done moves focus to the Needs me heading with its whole ring once the move is accepted${tag}`, async ({
      page,
    }) => {
      await start(page, '/', seedMerged);
      const button = page.getByRole('button', { name: 'Move merged to Done (1)' });
      await focusByScriptAfterKey(page, button);
      await page.keyboard.press('Enter');

      await expect(button).toHaveCount(0);
      await expect.poll(() => activeIsNeedsMeHead(page)).toBe(true);
      const head = page.locator('[data-column="needs-me"] .rumo-col-head');
      expect(await matchesFocusVisible(head)).toBe(true);
      expect((await outline(head)).style).toBe('solid');
      expect(await clippedRingPx(head)).toBeLessThanOrEqual(0);
    });

    test(`[web-342] the Needs me heading ring after an accepted move stays clear of the first card${tag}`, async ({
      page,
    }) => {
      await start(page, '/', seedMerged);
      const button = page.getByRole('button', { name: 'Move merged to Done (1)' });
      await focusByScriptAfterKey(page, button);
      await page.keyboard.press('Enter');
      await expect(button).toHaveCount(0);
      const head = page.locator('[data-column="needs-me"] .rumo-col-head');
      await expect(head).toBeFocused();
      const first = page.locator('[data-column="needs-me"] .rumo-card').first();
      await expect(first).toBeVisible();
      const overlap = await head.evaluate(
        (node, card) => {
          const style = getComputedStyle(node);
          const reach =
            Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
          return node.getBoundingClientRect().bottom + reach - card.getBoundingClientRect().top;
        },
        await first.elementHandle(),
      );
      expect(overlap).toBeLessThanOrEqual(0);
    });

    if (tag !== '')
      test(`[web-342] the Needs me heading ring after an accepted move is not cut by the board scroller at 768 px${tag}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 768, height: 1024 });
        await start(page, '/', seedMerged);
        const button = page.getByRole('button', { name: 'Move merged to Done (1)' });
        await focusByScriptAfterKey(page, button);
        await page.keyboard.press('Enter');
        await expect(button).toHaveCount(0);
        const head = page.locator('[data-column="needs-me"] .rumo-col-head');
        await expect(head).toBeFocused();
        expect(await clippedRingPx(head)).toBeLessThanOrEqual(0);
      });

    test(`[web-342] Enter on Move merged to Done keeps focus on the same button when the move is refused${tag}`, async ({
      page,
    }) => {
      const world = await start(page, '/', seedMerged);
      world.refusedMoves = 'The task changed.';
      const button = page.getByRole('button', { name: 'Move merged to Done (1)' });
      const pressed = await button.elementHandle();
      await focusByScriptAfterKey(page, button);
      await page.keyboard.press('Enter');

      await expect(page.getByRole('main').getByRole('alert')).toContainText("Couldn't move");
      await expect(button).toBeFocused();
      const same = await button.evaluate((node, handle) => node === handle, pressed);
      expect(same).toBe(true);
    });

    test(`[web-341] focus lands on the page start without an outline after Enter on a navigation link and after a click${tag}`, async ({
      page,
    }) => {
      await start(page, '/');
      const pageStart = page.locator('#page-start');
      const activeId = () => page.evaluate(() => document.activeElement?.id);

      await focusByScriptAfterKey(page, page.getByRole('link', { name: 'List' }).first());
      await page.keyboard.press('Enter');
      await expect.poll(activeId).toBe('page-start');
      await expect(page).toHaveURL(/\/list$/);
      expect((await outline(pageStart)).style).toBe('none');

      await page.getByRole('link', { name: 'Board' }).first().click();
      await expect(page).toHaveURL((url) => url.pathname === '/');
      await expect.poll(activeId).toBe('page-start');
      expect((await outline(pageStart)).style).toBe('none');
    });
  }
});

const settledLayout = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

const ringReach = (locator: Locator) =>
  locator.evaluate((node) => {
    const style = getComputedStyle(node);
    return Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
  });

const bottomBarTop = (page: Page) =>
  page.locator('.rumo-phone-nav').evaluate((node) => node.getBoundingClientRect().top);

async function seedDoneBoard(world: PhoneWorld): Promise<void> {
  await seedMerged(world);
  await world.seed({ id: 'finished', title: 'Finished work', status: 'done' });
}

test.describe('the bottom bar and the Done toggle', () => {
  for (const height of [812, 667]) {
    test(`[web-370] the Done toggle reached by key rests with its whole ring above the bottom bar at ${height} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 375, height });
      await start(page, '/', seedDoneBoard);
      const toggle = page.locator('[data-column="done"] button.rumo-col-head');
      await expect(toggle).toBeVisible();
      await focusByScriptAfterKey(page, toggle);
      await settledLayout(page);

      expect(await matchesFocusVisible(toggle)).toBe(true);
      const box = await toggle.boundingBox();
      if (box === null) throw new Error('the toggle has no box');
      const reach = await ringReach(toggle);
      expect(box.y + box.height + reach).toBeLessThanOrEqual(await bottomBarTop(page));
    });
  }

  test('[web-370] the last control of List at 768 px rests with its whole ring above the bottom bar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 600 });
    await start(page, '/list?status=backlog', async (world) => {
      for (let index = 0; index < 14; index += 1) {
        await world.seed({ id: `parked-${index}`, title: `Parked ${index}`, status: 'backlog' });
      }
    });
    const last = page.locator('main button:visible, main a[href]:visible').last();
    await expect(last).toBeVisible();
    await focusByScriptAfterKey(page, last);
    await settledLayout(page);

    expect(await matchesFocusVisible(last)).toBe(true);
    const box = await last.boundingBox();
    if (box === null) throw new Error('the last control has no box');
    const reach = await ringReach(last);
    expect(box.y + box.height + reach).toBeLessThanOrEqual(await bottomBarTop(page));
  });

  test('[web-371] with Done open the toggle draws its ring inside itself, clear of the first Done row', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await start(page, '/', seedDoneBoard);
    const toggle = page.locator('[data-column="done"] button.rumo-col-head');
    await focusByScriptAfterKey(page, toggle);
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const first = page.locator('[data-column="done"] .rumo-card').first();
    await expect(first).toBeVisible();
    await settledLayout(page);

    expect(await matchesFocusVisible(toggle)).toBe(true);
    expect((await outline(toggle)).style).toBe('solid');
    const overlap = await toggle.evaluate(
      (node, card) => {
        const style = getComputedStyle(node);
        const reach =
          Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
        return node.getBoundingClientRect().bottom + reach - card.getBoundingClientRect().top;
      },
      await first.elementHandle(),
    );
    expect(overlap).toBeLessThanOrEqual(0);
  });

  test('[web-372] Test keeps focus and its ring while it runs and after, and reads unavailable meanwhile @desktop', async ({
    page,
  }) => {
    await start(page, '/');
    await openServers(page);
    const dialog = page.getByRole('dialog', { name: 'Servers' });
    const test = dialog.getByRole('button', { name: /^Test / });
    await expect(test).toHaveText('Test');

    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/api\/version/, async (route) => {
      await held;
      await route.fallback();
    });
    await focusByScriptAfterKey(page, test);
    await page.keyboard.press('Enter');
    await expect(test).toHaveText('Testing…');
    await expect(test).toHaveAttribute('aria-disabled', 'true');

    expect(await test.evaluate((node) => document.activeElement === node)).toBe(true);
    expect(await matchesFocusVisible(test)).toBe(true);
    expect((await outline(test)).style).toBe('solid');

    release();
    await expect(test).toHaveText('Test');
    await expect(test).not.toHaveAttribute('aria-disabled');
    expect(await test.evaluate((node) => document.activeElement === node)).toBe(true);
    expect(await matchesFocusVisible(test)).toBe(true);
  });
});
