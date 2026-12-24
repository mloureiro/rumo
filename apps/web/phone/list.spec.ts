import { expect, test, type Locator, type Page } from '@playwright/test';

import { tokens } from '../src/theme/tokens.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const LONG_TITLE =
  'Renew the passport at the town hall and bring the old one, two photos and the receipt';
const LONG_TASK = 'task-long';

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
  test('[web-128] page headings take the Title size', async ({ page }) => {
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

    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect.poll(() => headingType(page)).toEqual(title);
  });
});

async function closedWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  const closed = { closed: true };
  await world.seed({
    id: 'task-plants',
    title: 'Water the plants',
    status: 'done',
    overrides: { ...closed, updatedAt: '2026-11-03T10:00:00.000Z' },
  });
  await world.seed({
    id: LONG_TASK,
    title: LONG_TITLE,
    status: 'done',
    overrides: { ...closed, projectId: PROJECT_ALPHA, updatedAt: '2026-11-02T10:00:00.000Z' },
  });
  await world.seed({
    id: 'task-invoice',
    title: 'File the invoice',
    status: 'backlog',
    overrides: { ...closed, updatedAt: '2026-11-01T10:00:00.000Z' },
  });
  return world;
}

async function openClosed(page: Page): Promise<void> {
  await serve(page.context(), await closedWorld());
  await page.goto('/list?status=closed');
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('list', { name: 'Closed' })).toBeVisible();
}

async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, token);
}

test.describe('the Closed group of List', () => {
  test('[web-068] caps the list at the list-page width, in line with its group @desktop', async ({
    page,
  }) => {
    await openClosed(page);
    const group = await page.getByRole('region', { name: /^Closed/ }).boundingBox();
    const list = await page.getByRole('list', { name: 'Closed' }).boundingBox();
    const root = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );

    expect(list?.width).toBeLessThanOrEqual(82.5 * root);
    expect(list?.x).toBeCloseTo(group?.x ?? Number.NaN, 0);
  });

  test('[web-068] draws the titles in the strong text colour @desktop', async ({ page }) => {
    await openClosed(page);
    const strong = await tokenColour(page, '--rumo-text-strong');
    const colourOf = (locator: Locator): Promise<string> =>
      locator.evaluate((element) => getComputedStyle(element).color);

    expect(await colourOf(page.getByRole('link', { name: 'File the invoice' }))).toBe(strong);
  });

  test('[web-068] puts the title on its own line above project, time and status', async ({
    page,
  }) => {
    await openClosed(page);
    const row = page.getByRole('listitem').filter({ hasText: LONG_TITLE });
    const link = row.getByRole('link', { name: LONG_TITLE });
    const title = await link.boundingBox();
    if (title === null) throw new Error('row not laid out');
    for (const detail of ['Alpha', 'Done']) {
      const box = await row.getByText(detail, { exact: true }).boundingBox();
      expect(box?.y).toBeGreaterThanOrEqual(title.y + title.height);
    }
    await expect(link).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('[web-068] opens the task on a tap on the row away from its title', async ({ page }) => {
    await openClosed(page);
    const row = page.getByRole('listitem').filter({ hasText: LONG_TITLE });

    const age = await row.getByText(/ ago$/).boundingBox();
    if (age === null) throw new Error('row not laid out');

    await page.touchscreen.tap(age.x + age.width / 2, age.y + age.height / 2);

    await expect(page.getByRole('heading', { name: LONG_TITLE })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(`/tasks/${LONG_TASK}`);
  });

  test('[web-068] opens the task from a click on the row away from its title, in the middle tier @desktop', async ({
    page,
  }) => {
    const { tablet, desktop } = tokens.breakpoint;
    const root = 16;
    await page.setViewportSize({ width: ((tablet + desktop) / 2) * root, height: 800 });
    await openClosed(page);
    const row = page.getByRole('listitem').filter({ hasText: LONG_TITLE });

    const age = await row.getByText(/ ago$/).boundingBox();
    if (age === null) throw new Error('row not laid out');

    await page.mouse.click(age.x + age.width / 2, age.y + age.height / 2);

    await expect(page.getByRole('heading', { name: LONG_TITLE })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(`/tasks/${LONG_TASK}`);
  });
});

const SILENT_SINCE = '2026-11-01T10:00:00.000Z';

test.describe('List on a phone', () => {
  test('[web-480] the signals above Needs me hold touch targets for their links and Take back', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seed({
      id: 'quiet',
      title: 'Quiet one',
      status: 'running',
      overrides: { lastActiveAt: SILENT_SINCE },
    });
    await world.seed({
      id: 'idea',
      title: 'An idea',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await serve(page.context(), world);
    await page.goto('/list?status=needs-me');
    await unlock(page);
    const signals = page.getByRole('list', { name: 'Signals' });
    await expect(signals.getByRole('button', { name: 'Take back' })).toBeVisible();

    const targets = signals.locator('a, button');
    await expect(targets).toHaveCount(3);
    for (const target of await targets.all()) {
      const box = await target.boundingBox();
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(tokens.size['touch-target']);
    }
  });
});
