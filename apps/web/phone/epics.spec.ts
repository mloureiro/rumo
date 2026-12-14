import { expect, test, type Page } from '@playwright/test';

import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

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
  await world.seed({
    id: 'e2',
    title: 'Todo in the epic',
    status: 'todo',
    overrides: { projectId: PROJECT_ALPHA, epicId: EPIC },
  });
  return world;
}

async function chooseEpicOf(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Project: / }).click();
  await page.getByRole('menuitem', { name: /^A project with a rather long name/ }).click();
  await page.getByRole('button', { name: /^Epic: / }).click();
  await page.getByRole('menuitem', { name: /^Rework the whole/ }).click();
}

test.describe('epic header and strip', () => {
  test('[web-140] the header stays on one row with a long epic name and the strip fits without scrolling sideways', async ({
    page,
  }) => {
    await serve(page.context(), await seededWorld());
    await page.goto('/');
    await unlock(page);
    await expect(page.getByRole('main')).toBeVisible();
    await chooseEpicOf(page);

    const header = page.locator('header');
    const pill = header.getByRole('button', { name: /^Epic: / });
    await expect(pill).toBeVisible();
    expect((await header.boundingBox())?.height).toBeLessThan(70);
    const tops = await Promise.all(
      [
        pill,
        header.getByRole('button', { name: /^Project: / }),
        header.getByRole('button', { name: 'New task' }),
      ].map(async (control) => (await control.boundingBox())?.y),
    );
    for (const top of tops) expect(Math.abs((top ?? 0) - (tops[0] ?? 0))).toBeLessThanOrEqual(8);

    const strip = page.getByRole('region', { name: 'Epic summary' });
    await expect(strip).toBeVisible();
    const more = strip.getByRole('button', { name: 'More' });
    const box = await more.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
