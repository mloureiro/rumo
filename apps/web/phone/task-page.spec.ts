import { expect, test, type Page } from '@playwright/test';

import { PhoneWorld, serve, unlock } from './world.js';

const paragraphs = (count: number): string =>
  Array.from(
    { length: count },
    (_, index) =>
      `Paragraph ${index + 1}: the agent weighed the options for the badge against the existing palette before asking.`,
  ).join('\n\n');

async function openPlain(
  page: Page,
  options: { readonly prompt: string; readonly icon?: string },
): Promise<void> {
  const world = new PhoneWorld();
  await world.seed({
    id: 'task-plain',
    title: 'Plain task',
    status: 'todo',
    prompt: options.prompt,
    ...(options.icon === undefined ? {} : { icon: options.icon }),
  });
  await world.seedNotes('task-plain', [{ id: 'n1', author: 'agent', body: 'A note after it' }]);
  await serve(page.context(), world);
  await page.goto('/tasks/task-plain');
  await unlock(page);
  await expect(page.getByRole('heading', { name: 'Plain task' })).toBeVisible();
}

test.describe('the task page header and prompt', () => {
  test('[web-045] a one-line prompt followed by a note shows no Show full prompt', async ({
    page,
  }) => {
    await openPlain(page, { prompt: 'Do the thing' });
    await expect(page.getByRole('article', { name: 'Prompt' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show full prompt' })).toHaveCount(0);
  });

  test('[web-045] a twelve-paragraph prompt shows Show full prompt', async ({ page }) => {
    await openPlain(page, { prompt: paragraphs(12) });
    await expect(page.getByRole('button', { name: 'Show full prompt' })).toBeVisible();
  });

  test('[web-037] sizes the items of the Task menu at the touch target', async ({ page }) => {
    await openPlain(page, { prompt: 'Do the thing' });
    await page.getByRole('button', { name: 'Task actions menu' }).click();
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeVisible();
    for (const item of await items.all()) {
      expect((await item.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test('[web-037] shows the Add a task icon button at rest, level with the breadcrumb @desktop', async ({
    page,
  }) => {
    await openPlain(page, { prompt: 'Do the thing' });
    const add = page.getByRole('button', { name: 'Add a task icon' });
    await page.mouse.move(0, 0);
    await expect(add).toHaveCSS('opacity', '1');
    const crumb = await page.getByRole('navigation', { name: 'Breadcrumb' }).boundingBox();
    const slot = await add.boundingBox();
    expect(Math.abs((slot?.x ?? 99) - (crumb?.x ?? 0))).toBeLessThanOrEqual(8);
  });
});
