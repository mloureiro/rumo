import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

interface Look {
  readonly background: string;
  readonly opacity: string;
  readonly label: string;
}

async function start(page: Page): Promise<void> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.seed({ id: 'task-talk', title: 'Talk to me', status: 'needs-me' });
  await world.seedNotes('task-talk', [{ id: 'n1', author: 'agent', body: 'Ready for you' }]);
  await serve(page.context(), world);
  await page.goto('/');
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function openNewTask(page: Page): Promise<Locator> {
  await page.locator('header').getByRole('button', { name: 'New task' }).click();
  const create = page.getByRole('dialog', { name: 'New task' }).getByRole('button', {
    name: 'Create task',
  });
  await expect(create).toBeDisabled();
  return create;
}

async function look(button: Locator): Promise<Look> {
  return button.evaluate((element) => {
    const label = element.querySelector('.mantine-Button-label') ?? element;
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      opacity: style.opacity,
      label: getComputedStyle(label).color,
    };
  });
}

async function resolved(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.backgroundColor = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, token);
}

test.describe('disabled filled buttons', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`[web-131] Create task and Send & continue share one disabled look, ${colorScheme} @desktop`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await start(page);
      await page.getByRole('link', { name: 'Talk to me' }).first().click();
      const send = page
        .getByRole('region', { name: 'Task actions' })
        .getByRole('button', { name: 'Send & continue' });
      await expect(send).toBeDisabled();
      const reply = await look(send);

      const create = await openNewTask(page);
      const dialog = await look(create);

      expect(dialog).toEqual(reply);
      expect(dialog.opacity).toBe('0.5');
      expect(dialog.background).toBe(await resolved(page, '--rumo-accent'));
    });
  }

  test('[web-131] Create task keeps the accent fill while it is disabled on a phone', async ({
    page,
  }) => {
    await start(page);
    const create = await openNewTask(page);
    const found = await look(create);
    expect(found.background).toBe(await resolved(page, '--rumo-accent'));
    expect(found.opacity).toBe('0.5');
  });
});

test.describe('Edit schedule', () => {
  test('[web-132] the Priority segments fill the dialog width on a phone', async ({ page }) => {
    const world = new PhoneWorld();
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
    await world.seedSchedule({ id: 'sched-1', title: 'Nightly build' });
    await serve(page.context(), world);
    await page.goto('/automation');
    await expect(page.getByLabel(/passphrase/i)).toBeVisible();
    await unlock(page);
    await page.getByRole('button', { name: 'Edit' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Edit schedule' });
    const group = dialog.getByRole('radiogroup', { name: 'Priority' });
    await expect(group).toBeVisible();

    const groupBox = await group.boundingBox();
    const titleBox = await dialog.getByLabel('Title').boundingBox();
    expect(Math.abs((groupBox?.width ?? 0) - (titleBox?.width ?? -1))).toBeLessThanOrEqual(1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
