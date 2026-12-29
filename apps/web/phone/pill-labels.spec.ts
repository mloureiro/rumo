import { expect, test, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { DIRECTORY_REPO } from '../test/task-world.js';
import { PhoneWorld, chooseProject, serve, unlock } from './world.js';

const PROJECT = '00000000-0000-4000-8000-0000000000b1';
const EPIC = '00000000-0000-4000-8000-0000000000e9';
const LABELS = [
  '.rumo-detail-pill-text',
  '.rumo-project-pill-label',
  '.rumo-runs-on-path',
  '.rumo-runs-on-path-head',
  '.rumo-runs-on-path-tail',
  '.rumo-details-under',
  '.rumo-scope-text',
].join(', ');

async function world(): Promise<PhoneWorld> {
  const seeded = new PhoneWorld();
  await seeded.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT, name: 'Billing gaps', icon: null, isDefault: false },
  ]);
  seeded.epicRows = [
    { id: EPIC, projectId: PROJECT, name: 'Shipping upgrades', icon: null, closed: false },
  ];
  seeded.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
  seeded.onlineWithinSeconds = 270;
  seeded.directories = [
    { id: DIRECTORY_REPO, path: '/work/shopping-app/pages', machine: 'laptop', projectId: PROJECT },
  ];
  await seeded.seed({
    id: 'task-1',
    title: 'A task',
    status: 'todo',
    overrides: {
      projectId: PROJECT,
      epicId: EPIC,
      priority: 'urgent',
      directoryId: DIRECTORY_REPO,
      machine: 'laptop',
    },
  });
  await seeded.seedSchedule({
    id: 'sched-1',
    title: 'Nightly paging',
    projectId: PROJECT,
    priority: 'urgent',
    machine: 'laptop',
    directoryId: DIRECTORY_REPO,
  });
  return seeded;
}

async function expectWholeLabels(page: Page, ...shown: readonly string[]): Promise<void> {
  const labels = page.locator(LABELS).filter({ visible: true });
  for (const text of shown) await expect(labels.filter({ hasText: text })).not.toHaveCount(0);
  const cut = await labels.evaluateAll((elements) =>
    elements
      .filter((element) => element.clientHeight > 0)
      .filter((element) => element.scrollHeight > element.clientHeight)
      .map((element) => `${element.className}: ${element.textContent}`),
  );
  expect(cut).toEqual([]);
}

for (const size of ['', ' @desktop']) {
  test(`[web-617] pill labels keep the tails of g and p${size}`, async ({ page }) => {
    await serve(page.context(), await world());
    await page.goto('/tasks/task-1?tab=details');
    await unlock(page);
    await expectWholeLabels(page, 'Urgent', 'Billing gaps', 'Shipping upgrades', 'shopping-app');

    await page.goto('/automation');
    await page.getByRole('button', { name: 'Edit' }).first().click();
    await expect(page.getByRole('dialog', { name: 'Edit schedule' })).toBeVisible();
    await expectWholeLabels(page, 'Urgent', 'shopping-app');

    await page.goto('/settings/machines/laptop');
    await expectWholeLabels(page, 'Billing gaps');

    await page.goto('/');
    await chooseProject(page, 'Billing gaps');
    await expectWholeLabels(page, 'Billing gaps');
    await page.locator('header').getByRole('button', { name: 'New task' }).click();
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await dialog.getByRole('button', { name: /More options/ }).click();
    await expectWholeLabels(page, 'Billing gaps', 'No epic');
  });
}
