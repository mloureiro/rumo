import { expect, test, type Locator, type Page } from '@playwright/test';

import { PhoneWorld, serve, unlock } from './world.js';

const COLUMNS = Array.from({ length: 12 }, (_, index) => `column-${index + 1}`);
const TABLE = [
  `| ${COLUMNS.join(' | ')} |`,
  `| ${COLUMNS.map(() => '---').join(' | ')} |`,
  `| ${COLUMNS.map((_, index) => `value-${index + 1}`).join(' | ')} |`,
].join('\n');
const WIDE_LINE = `const wide = '${'x'.repeat(400)}';`;
const WIDE_CONTENT = `${TABLE}\n\n\`\`\`ts\n${WIDE_LINE}\n\`\`\``;

async function openWide(page: Page, narrow = false): Promise<void> {
  if (narrow) await page.setViewportSize({ width: 375, height: 812 });
  const world = new PhoneWorld();
  await world.seed({
    id: 'task-wide',
    title: 'Wide content',
    status: 'todo',
    prompt: `Prompt first\n\n${WIDE_CONTENT}`,
  });
  await world.seedNotes('task-wide', [{ id: 'n1', author: 'agent', body: WIDE_CONTENT }]);
  await serve(page.context(), world);
  await page.goto('/tasks/task-wide');
  await unlock(page);
  await expect(page.getByRole('heading', { name: 'Wide content' })).toBeVisible();
}

const overflows = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => element.scrollWidth > element.clientWidth);

const documentFits = (page: Page): Promise<boolean> =>
  page.evaluate(
    () => document.documentElement.scrollWidth === document.documentElement.clientWidth,
  );

for (const viewport of ['', ' @desktop']) {
  test.describe(`wide markdown${viewport}`, () => {
    test(`[web-644] a wide table and a long code line scroll inside the message and not the page${viewport}`, async ({
      page,
    }) => {
      await openWide(page, viewport === '');
      const regions = page.getByRole('region', { name: 'Table' });
      await expect(regions).toHaveCount(2);

      expect(await documentFits(page)).toBe(true);
      for (const region of await regions.all()) {
        expect(await overflows(region)).toBe(true);
      }
      for (const block of await page.locator('.markdown pre').all()) {
        expect(await overflows(block)).toBe(true);
      }
    });

    for (const [name, scroller] of [
      ['table', (page: Page) => page.getByRole('region', { name: 'Table' }).last()],
      ['code line', (page: Page) => page.locator('.markdown pre').last()],
    ] as const) {
      test(`[web-644] the keyboard scrolls a wide ${name} sideways${viewport}`, async ({
        page,
      }) => {
        await openWide(page, viewport === '');
        const region = scroller(page);
        await region.scrollIntoViewIfNeeded();
        await region.focus();
        await expect(region).toBeFocused();
        const before = await region.evaluate((element) => element.scrollLeft);

        await expect
          .poll(async () => {
            await page.keyboard.press('ArrowRight');
            return region.evaluate((element) => element.scrollLeft);
          })
          .toBeGreaterThan(before);
        expect(await documentFits(page)).toBe(true);
      });
    }
  });
}

test('[web-645] a refused copy shows its message in the head of the block and the page still fits', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('denied')) },
      configurable: true,
    });
  });
  await openWide(page, true);
  const block = page.locator('.rumo-task-bubble .markdown-code');
  await block.getByRole('button', { name: 'Copy code' }).click();

  const refusal = block.getByRole('alert');
  await expect(refusal).toHaveText('The browser did not allow copying.');
  const head = await block.locator('.markdown-code-head').boundingBox();
  const message = await refusal.boundingBox();
  expect(message!.x).toBeGreaterThanOrEqual(head!.x);
  expect(message!.x + message!.width).toBeLessThanOrEqual(head!.x + head!.width);
  expect(await documentFits(page)).toBe(true);
});

test('[web-645] Copy code is a 44 px target on a phone', async ({ page }) => {
  await openWide(page, true);
  const buttons = await page.getByRole('button', { name: 'Copy code' }).all();
  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    const box = await button.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
});
