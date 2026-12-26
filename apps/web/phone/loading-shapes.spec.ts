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

const pulseOfCard = (page: Page, at: number) =>
  page.evaluate((time) => {
    const block = document.querySelector(".rumo-loading[data-shape='board'] > .rumo-loading-block");
    if (block === null) throw new Error('no card shape');
    for (const animation of block.getAnimations()) {
      animation.pause();
      animation.currentTime = time;
    }
    return { pulses: block.getAnimations().length, opacity: getComputedStyle(block).opacity };
  }, at);

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`[web-545] a card shape shows at full strength, with motion ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await serve(page.context(), await world());
    const release = await hold(page, listClientTasksRoute.path);
    await page.goto('/');
    await unlock(page);
    await expect(page.locator(".rumo-loading[data-shape='board']").first()).toBeAttached();

    const moving = reducedMotion === 'no-preference';
    expect(await pulseOfCard(page, 1000)).toEqual({ pulses: moving ? 1 : 0, opacity: '1' });
    expect((await pulseOfCard(page, 2000)).opacity).toBe(moving ? '0.55' : '1');
    release();
  });
}

const RETRYING = 'The tasks could not be loaded. Retrying.';

const FAILED_FIRST = [
  { name: 'the board', held: listClientTasksRoute.path, path: '/', words: RETRYING },
  { name: 'the List', held: listClientTasksRoute.path, path: '/list', words: RETRYING },
  {
    name: 'the task page',
    held: getClientTaskRoute.path,
    path: '/tasks/task-1',
    words: 'Could not load the task. The server could not finish the request.',
  },
];

for (const place of FAILED_FIRST) {
  test(`[web-618] ${place.name} keeps its failed first load through a retry until the answer arrives`, async ({
    page,
  }) => {
    await serve(page.context(), await world());
    let mode: 'fail' | 'hold' = 'fail';
    let retries = 0;
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**${place.held}*`, async (route) => {
      if (mode === 'fail') {
        await route.fulfill({
          status: 500,
          json: { error: { code: 'internal', message: 'The server failed.' } },
        });
        return;
      }
      retries += 1;
      await held;
      await route.fallback();
    });
    await page.goto(place.path);
    await unlock(page);

    const failure = page.getByRole('main').getByText(place.words);
    const shapes = page.locator('.rumo-loading');
    await expect(failure).toBeVisible({ timeout: 20_000 });
    await expect(shapes).toHaveCount(0);

    mode = 'hold';
    await expect.poll(() => retries, { timeout: 20_000 }).toBeGreaterThan(0);
    await expect(failure).toBeVisible();
    await expect(shapes).toHaveCount(0);

    release();
    await expect(page.getByText('A task').first()).toBeVisible();
    await expect(failure).toHaveCount(0);
  });
}

const ANSWER_STATES = [
  { name: 'shape', status: null, last: '.rumo-loading' },
  { name: 'failure', status: 500, last: '.rumo-notice' },
  { name: 'not-found notice', status: 404, last: '.rumo-notice' },
];

for (const state of ANSWER_STATES) {
  test(`[web-545] the ${state.name} in an open List row keeps its distance from the row edge`, async ({
    page,
  }) => {
    const seeded = await world();
    await seeded.seed({ id: 'task-2', title: 'Answer me', status: 'needs-me' });
    await serve(page.context(), seeded);
    await page.route(`**${getClientTaskRoute.path}*`, async (route) => {
      if (state.status === null) return;
      await route.fulfill({
        status: state.status,
        json: {
          error: { code: state.status === 404 ? 'not-found' : 'internal', message: 'No.' },
        },
      });
    });
    await page.goto('/list?status=needs-me');
    await unlock(page);
    const row = page.getByRole('listitem', { name: 'Answer me' });
    await row.getByRole('button', { name: 'Reply' }).click();
    const last = row.locator(`.rumo-list-answer > ${state.last}`);
    await expect(last).toBeVisible({ timeout: 20_000 });

    const [outer, inner] = await Promise.all([row.boundingBox(), last.boundingBox()]);
    expect(outer!.y + outer!.height - inner!.y - inner!.height).toBeGreaterThanOrEqual(12);
  });
}
