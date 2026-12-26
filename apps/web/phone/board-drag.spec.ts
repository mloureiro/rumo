import { expect, test } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

test('[web-029] dragging a card onto Done at 1280 does not scroll the page sideways and the drop lands @desktop', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: 't1', title: 'Mover', status: 'todo' });
  await world.seed({ id: 'n1', title: 'Needs a look', status: 'needs-me' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('link', { name: 'Mover' })).toBeVisible();

  const card = page.getByRole('link', { name: 'Mover' });
  const done = page.getByRole('region', { name: /^Done/ });
  const from = await card.boundingBox();
  const to = await done.boundingBox();
  if (from === null || to === null) throw new Error('no layout');
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 20 });
  await expect(page.getByText('Done · Newest first: it lands on top')).toBeVisible();
  const lifted = page.locator('article[data-lifted="true"]');
  await expect(lifted).toHaveCount(1);
  expect(await lifted.evaluate((element) => element.closest('.rumo-board') === null)).toBe(true);
  const scrolled = await page.evaluate(() => window.scrollX);
  expect(scrolled).toBe(0);
  await page.mouse.up();

  await expect(done.getByRole('link', { name: 'Mover' })).toBeVisible();
});

test('[web-570] the grip menu of a card in mid-screen stays between the header and the bar', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  for (let index = 0; index < 12; index += 1) {
    await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
  }
  await page.setViewportSize({ width: 375, height: 760 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  const grip = page.getByRole('button', { name: 'Move Queued 5', exact: true });
  await grip.evaluate((button) => button.scrollIntoView({ block: 'center' }));

  await grip.click();

  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const header = (await page.locator('.rumo-header').boundingBox())!;
  const bar = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
  await expect
    .poll(async () => {
      const box = (await menu.boundingBox())!;
      return box.y >= header.y + header.height && box.y + box.height <= bar.y;
    })
    .toBe(true);
  const last = menu.getByRole('menuitem').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test('[web-570] the reason under a move that is not offered reads at 4.5 to 1 in every theme @desktop', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.seed({ id: 'only', title: 'Only one', status: 'todo' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await page.getByRole('button', { name: 'Move Only one', exact: true }).click();
  const reason = page.getByRole('menu').locator('.rumo-grip-reason').first();
  await expect(reason).toBeVisible();

  const themes = [null, 'n1', 'n3', 'n4', 'n6', 'p0', 'p1', 'p2', 'p3', 'p5'];
  for (const scheme of ['light', 'dark']) {
    for (const theme of themes) {
      const ratio = await reason.evaluate(
        (element, { theme, scheme }) => {
          const root = document.documentElement;
          root.setAttribute('data-mantine-color-scheme', scheme);
          if (theme === null) root.removeAttribute('data-rumo-theme');
          else root.setAttribute('data-rumo-theme', theme);
          const luminance = (colour: string): number => {
            const [red, green, blue] = colour
              .match(/[\d.]+/g)!
              .slice(0, 3)
              .map((part) => {
                const value = Number(part) / 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
              });
            return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
          };
          const ground = getComputedStyle(element.closest('[role="menu"]')!).backgroundColor;
          const [light, dark] = [getComputedStyle(element).color, ground]
            .map(luminance)
            .sort((a, b) => b - a);
          return (light! + 0.05) / (dark! + 0.05);
        },
        { theme, scheme },
      );
      expect(ratio, `${theme ?? 'default'} ${scheme}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test('[web-571] at 375 the toast of a move stands above the line of keys and leaves it in view', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  for (let index = 0; index < 3; index += 1) {
    await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
  }
  await page.setViewportSize({ width: 375, height: 760 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await page.getByRole('button', { name: 'Move Queued 0', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Move to bottom' }).click();
  const toast = page.locator('.rumo-toasts > *').first();
  await expect(toast).toBeVisible();

  await page.getByRole('button', { name: 'Move Queued 1', exact: true }).focus();
  await page.keyboard.press(' ');

  const hint = page.locator('.rumo-key-hint');
  await expect(hint).toBeVisible();
  await expect(toast).toBeVisible();
  const stack = (await toast.boundingBox())!;
  expect(stack.y + stack.height).toBeLessThanOrEqual((await hint.boundingBox())!.y);
});

test('[web-572] at 375 a card moved from the menu is not left under the toast that says so', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  for (let index = 0; index < 14; index += 1) {
    await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
  }
  await page.setViewportSize({ width: 375, height: 760 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await page.getByRole('button', { name: 'Move Queued 0', exact: true }).press('Enter');
  await page.getByRole('menuitem', { name: 'Move to bottom' }).press('Enter');
  const toast = page.locator('.rumo-toasts > *').first();
  await expect(toast).toBeVisible();

  const card = page.locator('[data-card]', { hasText: /Queued 0$/ });
  await expect
    .poll(async () => {
      const moved = (await card.boundingBox())!;
      return moved.y + moved.height - (await toast.boundingBox())!.y;
    })
    .toBeLessThanOrEqual(0);
  await expect(card).toBeInViewport({ ratio: 1 });
});

for (const queued of [0, 2]) {
  test(`[web-503] on a phone no box moves between a place and a refusal, with ${queued} cards in Todo`, async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
    await world.seed({ id: 'n1', title: 'Asking', status: 'needs-me' });
    for (let index = 0; index < queued; index += 1) {
      await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
    }
    await page.setViewportSize({ width: 375, height: 1100 });
    await serve(page.context(), world);
    await page.goto('/');
    await unlock(page);
    const card = (await page.getByRole('link', { name: 'Asking' }).boundingBox())!;
    const section = (name: string) => page.locator(`section[data-column="${name}"]`);
    const tops = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('section[data-column]')].map((box) =>
          Math.round(box.getBoundingClientRect().top),
        ),
      );
    const label = page.locator('.rumo-drag-label');
    const over = async (name: string, part: number): Promise<void> => {
      const box = (await section(name).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height * part, { steps: 4 });
    };
    await page.mouse.move(card.x + 20, card.y + 10);
    await page.mouse.down();
    await page.mouse.move(card.x + 40, card.y + 20, { steps: 4 });
    await over('todo', 0.3);
    await expect(label).toContainText(`of ${queued + 1}`);
    const atPlace = await tops();

    for (const refusing of ['running', 'proposals']) {
      await over(refusing, 0.5);
      await expect(label).toContainText(/moves a task here|proposes a task/);
      expect(await tops(), refusing).toEqual(atPlace);
    }

    await over('todo', 0.9);
    const said = new Set<string>();
    const start = (await section('todo').boundingBox())!;
    for (let step = 0; step < 8; step += 1) {
      await page.mouse.move(start.x + 100, start.y + start.height - 10 - step);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
      said.add((await label.textContent())!);
    }
    expect([...said]).toHaveLength(1);
    await page.mouse.up();
    const written = [...said][0]!.includes(`of ${queued + 1}`) ? 'todo' : 'needs-me';
    await expect(section(written).getByRole('link', { name: 'Asking' })).toBeVisible();
  });
}

for (const [width, path, tag] of [
  [375, '/', ''],
  [375, '/list?status=todo', ''],
  [768, '/', ' @desktop'],
  [768, '/list?status=todo', ' @desktop'],
] as const) {
  test(`[web-571] a toast never covers the place or its label at ${width} on ${path}${tag}`, async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
    for (let index = 0; index < 18; index += 1) {
      await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
    }
    await page.setViewportSize({ width, height: 760 });
    await serve(page.context(), world);
    await page.goto(path);
    await unlock(page);
    await page.getByRole('button', { name: 'Move Queued 0', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move down' }).click();
    const toast = page.locator('.rumo-toasts > *').first();
    await expect(toast).toBeVisible();
    await page.getByRole('button', { name: 'Move Queued 1', exact: true }).focus();
    await page.keyboard.press(' ');
    const place = page.locator('.rumo-drop-place');
    const label = page.locator('.rumo-drop-place .rumo-drag-label');

    for (let step = 2; step <= 14; step += 1) {
      await page.keyboard.press('ArrowDown');
      await expect(label).toContainText(`${step} of 18`);
      const above = (await place.boundingBox())!;
      const stack = (await toast.boundingBox())!;
      expect(above.y + above.height, `step ${step}`).toBeLessThanOrEqual(stack.y);
    }
  });
}
