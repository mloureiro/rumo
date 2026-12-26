import {
  clientTranscriptRunsRoute,
  getClientTaskRoute,
  listClientMachinesRoute,
  listClientTasksRoute,
} from '@rumo/contract';
import { expect, test, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

interface Place {
  readonly name: string;
  readonly held: string;
  readonly path: string;
  readonly root: string;
  readonly shape: 'board' | 'card' | 'rows';
}

const PLACES: readonly Place[] = [
  {
    name: 'a Settings list',
    held: listClientMachinesRoute.path,
    path: '/settings/machines',
    root: '.rumo-settings-page',
    shape: 'rows',
  },
  {
    name: 'the board',
    held: listClientTasksRoute.path,
    path: '/',
    root: '.rumo-board',
    shape: 'board',
  },
  {
    name: 'the List',
    held: listClientTasksRoute.path,
    path: '/list?status=todo,done',
    root: '.rumo-list',
    shape: 'rows',
  },
  {
    name: 'the task page',
    held: getClientTaskRoute.path,
    path: '/tasks/task-1',
    root: 'main',
    shape: 'rows',
  },
  {
    name: 'the runs of a task',
    held: clientTranscriptRunsRoute.path,
    path: '/tasks/task-1?tab=runs',
    root: '.rumo-task-runs',
    shape: 'rows',
  },
];

async function world(): Promise<PhoneWorld> {
  const seeded = new PhoneWorld();
  await seeded.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await seeded.seed({ id: 'task-1', title: 'A task', status: 'todo' });
  return seeded;
}

async function hold(page: Page, path: string): Promise<() => void> {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${path}*`, async (route) => {
    await held;
    await route.fallback();
  });
  return release;
}

const seek = (page: Page, time: number): Promise<number> =>
  page.evaluate((at) => {
    const appearing = document
      .getAnimations()
      .filter(
        (animation) =>
          animation instanceof CSSAnimation && animation.animationName === 'rumo-loading-appear',
      );
    for (const animation of appearing) {
      animation.pause();
      animation.currentTime = at;
    }
    return appearing.length;
  }, time);

const pulsing = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation instanceof CSSAnimation && animation.animationName === 'rumo-loading-pulse',
        ).length,
  );

for (const place of PLACES) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`[web-545] ${place.name} still loading shows its shape after one second, says it once and shows no count, with motion ${reducedMotion}`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion });
      await serve(page.context(), await world());
      const release = await hold(page, place.held);
      await page.goto(place.path);
      await unlock(page);

      const words = page.getByRole('main').getByText('Loading…');
      const shapes = page.locator(`.rumo-loading[data-shape='${place.shape}']`);
      await expect(words).toHaveCount(1);
      await expect(shapes.first()).toBeAttached();

      expect(await seek(page, 999)).toBeGreaterThan(0);
      await expect(words).toBeHidden();
      await expect(shapes.first()).toBeHidden();
      await seek(page, 1000);
      await expect(words).toBeVisible();
      await expect(shapes.first()).toBeVisible();
      await expect(page.locator(place.root)).not.toContainText(/\d/);
      if (reducedMotion === 'reduce') expect(await pulsing(page)).toBe(0);
      else if (place.shape === 'board') expect(await pulsing(page)).toBeGreaterThan(0);

      release();
      await expect(words).toHaveCount(0);
      await expect(page.locator('.rumo-loading')).toHaveCount(0);
    });
  }
}

test('[web-545] a board whose first load failed says so', async ({ page }) => {
  await serve(page.context(), await world());
  await page.route(`**${listClientTasksRoute.path}*`, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: 'internal', message: 'The server failed.' } },
    }),
  );
  await page.goto('/');
  await unlock(page);

  await expect(page.getByText(/Could not refresh the board/)).toBeVisible({ timeout: 20_000 });
});
