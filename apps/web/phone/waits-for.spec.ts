import { expect, test } from '@playwright/test';

import { PROJECT_ALPHA } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const EPIC = '55555555-5555-4555-8555-555555555551';

test.describe('the Waits for row and the task picker on a phone', () => {
  test('[web-146] sizes the targets at the touch target and keeps the page from scrolling sideways', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seedProjects([
      { id: '11111111-1111-4111-8111-111111111111', name: null, icon: null, isDefault: true },
      { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    ]);
    world.epicRows = [
      { id: EPIC, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
    ];
    const inLaunch = { projectId: PROJECT_ALPHA, epicId: EPIC };
    await world.seed({ id: 't', title: 'Publish the notes', status: 'todo', overrides: inLaunch });
    await world.seed({
      id: 'a',
      title: 'Design the schema',
      status: 'running',
      overrides: inLaunch,
    });
    await world.seed({
      id: 'b',
      title: 'Review the pull request that moves every task title into the sealed document store',
      status: 'todo',
      overrides: inLaunch,
    });
    world.dependencies.set('t', ['a']);
    await serve(page.context(), world);
    await page.goto('/tasks/t?tab=details');
    await unlock(page);
    await page.getByRole('button', { name: /^Details/ }).click();

    const add = page.getByRole('button', { name: 'Add task to wait for' });
    expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await add.click();
    const search = page.getByRole('textbox', { name: 'Search tasks' });
    await expect(search).toBeFocused();
    expect((await search.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    for (const option of await page.getByRole('option').all()) {
      expect((await option.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBe(0);
  });
});
