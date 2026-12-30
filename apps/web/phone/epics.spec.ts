import { createClientEpicRoute, deleteClientEpicRoute } from '@rumo/contract';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import {
  PhoneWorld,
  serve,
  unlock,
  chooseProjectStarting,
  chooseEpicStarting,
  openNewEpicFromScope,
  scopePill,
} from './world.js';

const EPIC = '55555555-5555-4555-8555-555555555551';
const LONG_NAME = 'Rework the whole onboarding flow so a new account reaches its first task sooner';

async function seededWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'A project with a rather long name', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC, projectId: PROJECT_ALPHA, name: LONG_NAME, icon: '🚀', closed: false },
  ];
  await world.seed({
    id: 'e1',
    title: 'Needs an answer',
    status: 'needs-me',
    overrides: { projectId: PROJECT_ALPHA, epicId: EPIC },
  });
  const statuses = ['todo', 'running', 'waiting', 'backlog', 'done'] as const;
  for (const status of statuses) {
    await world.seed({
      id: `s-${status}`,
      title: `In the epic: ${status}`,
      status,
      overrides: { projectId: PROJECT_ALPHA, epicId: EPIC },
    });
  }
  return world;
}

async function chooseEpicOf(page: Page): Promise<void> {
  await chooseProjectStarting(page, 'A project with a rather long name');
  await chooseEpicStarting(page, 'Rework the whole');
}

const ROOT_TITLE =
  'Plan the whole onboarding rework, from the first screen a new account sees to its first finished task';

async function rootedWorld(): Promise<PhoneWorld> {
  const world = await seededWorld();
  await world.seed({
    id: 'root',
    title: ROOT_TITLE,
    status: 'done',
    icon: '🧭',
    overrides: { projectId: PROJECT_ALPHA, epicId: EPIC },
  });
  for (const task of world.tasks) if (task.id !== 'root') task.parentId = 'root';
  return world;
}

async function openRooted(page: Page): Promise<Locator> {
  await serve(page.context(), await rootedWorld());
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
  await chooseEpicOf(page);
  const line = page.getByRole('region', { name: 'Chosen epic' });
  await expect(line.getByRole('link', { name: ROOT_TITLE })).toBeVisible();
  return line;
}

const middles = (controls: readonly Locator[]): Promise<number[]> =>
  Promise.all(
    controls.map(async (control) => {
      const box = await control.boundingBox();
      if (box === null) throw new Error('a control of the epic line has no box');
      return box.y + box.height / 2;
    }),
  );

const sidewaysOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('the epic line', () => {
  test('[web-569] on a phone the line is one row with 44 px actions and no sideways scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const line = await openRooted(page);
    const controls = [
      line.getByRole('link'),
      ...['Rename', 'Delete', 'Close epic'].map((name) => line.getByRole('button', { name })),
    ];
    const rows = await middles(controls);
    for (const row of rows) expect(Math.abs(row - (rows[0] ?? 0))).toBeLessThanOrEqual(1);
    for (const control of controls) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    for (const control of controls.slice(1)) {
      expect((await control.boundingBox())?.width).toBeGreaterThanOrEqual(44);
    }
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1);
  });

  test('[web-567] on a phone Rename turns the line into one row that keeps the field focused and saves on Enter', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const line = await openRooted(page);
    await line.getByRole('button', { name: 'Rename' }).click();
    const field = line.getByRole('textbox', { name: 'Epic name' });
    await expect(field).toBeFocused();
    const controls = [
      line.getByRole('button', { name: /^Change icon for/ }),
      field,
      line.getByRole('button', { name: 'Cancel' }),
      line.getByRole('button', { name: 'Save' }),
    ];
    const rows = await middles(controls);
    for (const row of rows) expect(Math.abs(row - (rows[0] ?? 0))).toBeLessThanOrEqual(1);
    for (const control of controls) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(1);
    await field.fill('Go live');
    await field.press('Enter');
    await expect(page.getByRole('button', { name: /^Scope: .*, Go live$/ })).toBeVisible();
    await expect(line.getByRole('button', { name: 'Rename' })).toBeFocused();
  });

  test('[web-566] at desktop width the line stays at the left when the board scrolls sideways and scrolls away with it @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    const line = await openRooted(page);
    const rows = await middles([
      line.getByRole('link'),
      line.getByRole('button', { name: 'Rename' }),
      line.getByRole('button', { name: 'Close epic' }),
    ]);
    for (const row of rows) expect(Math.abs(row - (rows[0] ?? 0))).toBeLessThanOrEqual(1);
    expect(await sidewaysOverflow(page)).toBe(0);

    await page.setViewportSize({ width: 768, height: 420 });
    const main = page.getByRole('main');
    const before = await line.boundingBox();
    const scrolled = await main.evaluate((node) => {
      node.scrollLeft = node.scrollWidth;
      return node.scrollLeft;
    });
    expect(scrolled).toBeGreaterThan(0);
    expect((await line.boundingBox())?.x).toBe(before?.x);
    await expect
      .poll(() => main.evaluate((node) => node.scrollHeight - node.clientHeight))
      .toBeGreaterThanOrEqual(60);
    await main.evaluate((node) => node.scrollBy(0, 60));
    await expect
      .poll(async () => (await line.boundingBox())?.y)
      .toBeLessThan((before?.y ?? 0) - 30);
  });

  test('[web-373] at desktop width a long project and a long epic truncate in the header without scrolling the page sideways @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await serve(page.context(), await seededWorld());
    await page.goto('/');
    await unlock(page);
    await expect(page.getByRole('main')).toBeVisible();
    await chooseEpicOf(page);

    const header = page.locator('header');
    await expect(
      header.getByRole('button', { name: /^Scope: .*, Rework the whole/ }),
    ).toBeVisible();
    const newTask = header.getByRole('button', { name: 'New task' });
    await expect(newTask).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    const box = await newTask.boundingBox();
    if (box === null) throw new Error('New task has no box');
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
  });

  test('[web-568] a refused Delete leaves the focus on the button that asked for it', async ({
    page,
  }) => {
    const world = await seededWorld();
    await serve(page.context(), world);
    await page.goto('/');
    await unlock(page);
    await expect(page.getByRole('main')).toBeVisible();
    await chooseEpicOf(page);
    await page
      .getByRole('region', { name: 'Chosen epic' })
      .getByRole('button', { name: 'Delete' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Delete epic' });
    const confirm = dialog.getByRole('button', { name: 'Delete epic' });
    world.failEpicWrites = true;
    await confirm.focus();
    await page.keyboard.press('Enter');

    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(confirm).toBeFocused();
  });

  test('[web-374] a confirmation failure box keeps its icon square and on the first line when the sentence wraps', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await serve(page.context(), await seededWorld());
    await page.route(new RegExp(deleteClientEpicRoute.path), async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal', message: 'internal error' } }),
      });
    });
    await page.goto('/');
    await unlock(page);
    await expect(page.getByRole('main')).toBeVisible();
    await chooseEpicOf(page);

    await page
      .getByRole('region', { name: 'Chosen epic' })
      .getByRole('button', { name: 'Delete' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Delete epic' });
    await dialog.getByRole('button', { name: 'Delete epic' }).click();
    const icon = dialog.locator('.rumo-notice > svg');
    await expect(icon).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );

    const box = await icon.boundingBox();
    if (box === null) throw new Error('the failure icon has no box');
    expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(0.5);

    const lines = await dialog.locator('.rumo-notice-text').evaluate((node) => {
      const sentence = [...node.childNodes].find((child) => child.nodeType === Node.TEXT_NODE);
      if (sentence === undefined) throw new Error('the failure box has no sentence');
      const range = document.createRange();
      range.selectNodeContents(sentence);
      return [...range.getClientRects()].map((rect) => rect.top);
    });
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const offset = box.y - (lines[0] ?? 0);
    expect(offset).toBeGreaterThanOrEqual(-0.5);
    expect(offset).toBeLessThanOrEqual(4);
  });
});

async function worldWithNoEpic(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'A project with a rather long name', icon: null, isDefault: false },
  ]);
  return world;
}

async function chooseProjectWithNoEpic(page: Page, world: PhoneWorld): Promise<void> {
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
  await chooseProjectStarting(page, 'A project with a rather long name');
  await expect(scopePill(page)).toHaveAccessibleName(
    /^Scope: .*, A project with a rather long name$/,
  );
}

async function createFromNewTask(page: Page): Promise<void> {
  const world = await worldWithNoEpic();
  await chooseProjectWithNoEpic(page, world);
  await page.getByRole('button', { name: 'New task' }).click();
  const newTask = page.getByRole('dialog', { name: 'New task' });
  await newTask.getByRole('textbox', { name: 'Prompt' }).fill('Ship the rollout');
  await newTask.getByRole('button', { name: 'More options' }).click();
  const field = newTask.getByRole('combobox', { name: 'Epic: No epic' });
  const newEpic = page.getByRole('dialog', { name: /^New epic in / });
  const openNewEpic = async (): Promise<void> => {
    await field.click();
    await page.getByRole('option', { name: 'New epic…' }).click();
    await expect(newEpic.getByRole('textbox', { name: 'Name' })).toBeFocused();
  };

  await openNewEpic();
  const covered = await newTask.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.bottom - 8);
    return top !== null && !node.contains(top);
  });
  expect(covered).toBe(true);
  await page.keyboard.press('Escape');
  await expect(newEpic).toBeHidden();
  await expect(newTask).toBeVisible();
  await expect(field).toBeFocused();

  await openNewEpic();
  await page.keyboard.type('Payments');
  await page.keyboard.press('Enter');
  await expect(newEpic).toBeHidden();
  await expect(newTask.getByRole('combobox', { name: 'Epic: Payments' })).toBeFocused();
  await expect(newTask.getByRole('textbox', { name: 'Prompt' })).toHaveValue('Ship the rollout');
  expect(world.writes.map((write) => write.path)).toEqual([createClientEpicRoute.path]);
}

test.describe('New epic', () => {
  test('[web-411] the dialog opens over New task, Escape closes only it, Enter creates only the epic and focus returns to the field', async ({
    page,
  }) => {
    await createFromNewTask(page);
  });

  test('[web-411] at desktop width the dialog opens over New task and closes alone @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await createFromNewTask(page);
  });

  test('[web-413] at 375 px in a project with no epic the header is on one row and neither the page nor the dialog scrolls sideways', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await chooseProjectWithNoEpic(page, await worldWithNoEpic());
    const header = page.locator('header');
    expect((await header.boundingBox())?.height).toBeLessThan(70);

    await openNewEpicFromScope(page);
    const dialog = page.getByRole('dialog', { name: /^New epic in / });
    await dialog.getByRole('textbox', { name: 'Name' }).fill(LONG_NAME);
    const sideways = await dialog.evaluate((node) => [
      node.scrollWidth - node.clientWidth,
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ]);
    for (const overflow of sideways) expect(overflow).toBeLessThanOrEqual(1);
    for (const control of [
      dialog.getByRole('button', { name: 'Add an epic icon' }),
      dialog.getByRole('textbox', { name: 'Name' }),
      dialog.getByRole('button', { name: 'Create epic' }),
    ]) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(scopePill(page)).toBeFocused();
  });
});
