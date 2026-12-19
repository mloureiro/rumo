import {
  configureClientTaskRoute,
  createClientTaskRoute,
  getClientSettingsRoute,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { OWNER_KEYS } from '../test/board-world.js';
import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { DIRECTORY_REPO } from '../test/task-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const GAP = 16;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no layout');
  return box;
}

const overlap = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const toastOf = (page: Page): Locator => page.locator('.rumo-toasts [data-tone="danger"]');

async function switchLook(input: Locator): Promise<readonly string[]> {
  return input.evaluate((element) => {
    const track = element.nextElementSibling;
    const thumb = track?.querySelector('.mantine-Switch-thumb');
    if (!(track instanceof HTMLElement) || !(thumb instanceof HTMLElement)) {
      throw new Error('no switch track');
    }
    return [
      getComputedStyle(track).backgroundColor,
      getComputedStyle(thumb).backgroundColor,
      getComputedStyle(track).cursor,
    ];
  });
}

const trackFill = (input: Locator): Promise<string> =>
  input.evaluate(async (element) => {
    const track = element.nextElementSibling;
    if (!(track instanceof HTMLElement)) throw new Error('no switch track');
    await Promise.all(track.getAnimations().map((animation) => animation.finished));
    return getComputedStyle(track).backgroundColor;
  });

const raisedSurface = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--rumo-surface-raised)';
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });

function hold(world: PhoneWorld): () => void {
  let release: () => void = () => undefined;
  world.holdWrites = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}

async function start(page: Page, world: PhoneWorld, path = '/'): Promise<void> {
  await serve(page.context(), world);
  await page.goto(path);
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function baseWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
  world.onlineWithinSeconds = 270;
  world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' }];
  return world;
}

for (const tag of ['', ' @desktop']) {
  test.describe(`where the toast sits below 75em${tag}`, () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test(`[web-235] on the board the toast sits 16 px above the bottom bar and clear of the failure notice${tag}`, async ({
      page,
    }) => {
      const world = await baseWorld();
      const sealed = await seal(
        await OWNER_KEYS,
        bindings.pr('merged'),
        'https://example.test/pr/1',
      );
      await world.seed({
        id: 'merged',
        title: 'Merged one',
        status: 'needs-me',
        overrides: { prs: [{ id: 'pr', pr: sealed, state: 'merged' }] },
      });
      world.refusedMoves = 'The task changed.';
      await start(page, world);
      await page.getByRole('button', { name: 'Move merged to Done (1)' }).click();

      const notice = page.getByRole('main').getByRole('alert');
      const sentence =
        "Couldn't move Merged one to Done. It is running: wait until it reports back.";
      await expect(notice).toContainText(sentence);
      await expect(toastOf(page)).toContainText(sentence);
      const toast = await boxOf(toastOf(page));
      const bar = await boxOf(page.locator('.rumo-phone-nav'));
      expect(Math.abs(bar.y - (toast.y + toast.height) - GAP)).toBeLessThanOrEqual(1);
      expect(overlap(toast, await boxOf(notice))).toBe(false);
    });

    test(`[web-235] on the task page the toast sits 16 px under the header${tag}`, async ({
      page,
    }) => {
      const world = await baseWorld();
      await world.seed({ id: 'plain', title: 'Plain task', status: 'todo' });
      world.failCommand = configureClientTaskRoute.path;
      await start(page, world, '/tasks/plain');
      await page.getByRole('button', { name: /^Details/ }).click();
      await page.getByRole('switch', { name: 'Agent may mark it done' }).focus();
      await page.keyboard.press('Space');

      await expect(toastOf(page)).toContainText('Not saved. Try again.');
      const toast = await boxOf(toastOf(page));
      const header = await boxOf(page.locator('header.rumo-header'));
      expect(Math.abs(toast.y - (header.height + GAP))).toBeLessThanOrEqual(1);
    });

    test(`[web-230] the task page switch keeps focus after a failed save${tag}`, async ({
      page,
    }) => {
      const world = await baseWorld();
      await world.seed({ id: 'plain', title: 'Plain task', status: 'todo' });
      world.failCommand = configureClientTaskRoute.path;
      await start(page, world, '/tasks/plain');
      await page.getByRole('button', { name: /^Details/ }).click();
      const autoDone = page.getByRole('switch', { name: 'Agent may mark it done' });
      await autoDone.focus();
      await page.keyboard.press('Space');

      await expect(toastOf(page)).toContainText('Not saved. Try again.');
      await expect(autoDone).toBeFocused();
    });

    test(`[web-235] with New task open the toast sits at the top, clear of the failure line and Create task${tag}`, async ({
      page,
    }) => {
      await start(page, await baseWorld());
      await page.context().route(
        (url) => url.pathname === createClientTaskRoute.path,
        (route) =>
          route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'conflict', message: 'The task changed.' } }),
          }),
      );
      await page.locator('header').getByRole('button', { name: 'New task' }).click();
      const dialog = page.getByRole('dialog', { name: 'New task' });
      await dialog.getByRole('textbox', { name: 'Prompt' }).fill('Fix the badge');
      const create = dialog.getByRole('button', { name: 'Create task' });
      await create.click();

      const line = dialog.getByRole('alert');
      const sentence = 'The task could not be created. The server refused it in its current state.';
      await expect(line).toContainText(sentence);
      await expect(toastOf(page)).toContainText(sentence);
      const toast = await boxOf(toastOf(page));
      const header = await boxOf(page.locator('header.rumo-header'));
      expect(Math.abs(toast.y - (header.height + GAP))).toBeLessThanOrEqual(1);
      expect(overlap(toast, await boxOf(line))).toBe(false);
      expect(overlap(toast, await boxOf(create))).toBe(false);
    });

    test(`[web-230] the machine grant switch keeps focus after a failed save${tag}`, async ({
      page,
    }) => {
      const world = await baseWorld();
      world.failing.add('grant');
      await start(page, world, '/settings/machines/laptop');
      const grant = page.getByRole('switch', { name: 'laptop may act as me' });
      await grant.focus();
      await page.keyboard.press('Space');

      await expect(toastOf(page)).toContainText('The grant could not be changed.');
      await expect(grant).toBeFocused();
    });

    test(`[web-230] the machine grant switch shows the disabled look and keeps focus while it saves${tag}`, async ({
      page,
    }) => {
      const world = await baseWorld();
      await start(page, world, '/settings/machines/laptop');
      const grant = page.getByRole('switch', { name: 'laptop may act as me' });
      await grant.focus();
      const idle = await switchLook(grant);
      const release = hold(world);
      await page.keyboard.press('Space');

      await expect(grant).toHaveAttribute('aria-disabled', 'true');
      await expect(grant).toBeFocused();
      expect(await switchLook(grant)).not.toEqual(idle);
      release();
      await expect(grant).not.toHaveAttribute('aria-disabled', 'true');
    });

    test(`[web-230] the task page switch shows the disabled look and keeps focus while it saves${tag}`, async ({
      page,
    }) => {
      const world = await baseWorld();
      await world.seed({ id: 'plain', title: 'Plain task', status: 'todo' });
      await start(page, world, '/tasks/plain');
      await page.getByRole('button', { name: /^Details/ }).click();
      const autoDone = page.getByRole('switch', { name: 'Agent may mark it done' });
      await autoDone.focus();
      const idle = await switchLook(autoDone);
      const release = hold(world);
      await page.keyboard.press('Space');

      await expect(autoDone).toHaveAttribute('aria-disabled', 'true');
      await expect(autoDone).toBeFocused();
      expect(await switchLook(autoDone)).not.toEqual(idle);
      release();
      await expect(autoDone).not.toHaveAttribute('aria-disabled', 'true');
    });

    test(`[web-230] in a dark theme a saving switch that is on keeps a track apart from the raised surface${tag}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      const world = await baseWorld();
      await start(page, world, '/settings/machines/laptop');
      const grant = page.getByRole('switch', { name: 'laptop may act as me' });
      await grant.focus();
      await page.keyboard.press('Space');
      await expect(grant).toBeChecked();
      await expect(grant).not.toHaveAttribute('aria-disabled', 'true');
      const release = hold(world);
      await grant.click({ force: true });
      await page.mouse.move(0, 0);

      await expect(grant).toHaveAttribute('aria-disabled', 'true');
      await expect(grant).toBeChecked();
      expect(await trackFill(grant)).not.toBe(await raisedSurface(page));
      release();
    });

    test(`[web-230] in a dark theme the Notifications switch keeps a track apart from the raised surface while settings load${tag}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      const world = await baseWorld();
      await serve(page.context(), world);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.context().route(
        (url) => url.pathname === getClientSettingsRoute.path,
        async (route) => {
          await gate;
          await route.fallback();
        },
      );
      await page.goto('/settings/notifications');
      await unlock(page);
      const notify = page.getByRole('switch', { name: 'Notify me when a task needs me' });
      await expect(notify).toBeDisabled();
      expect(await trackFill(notify)).not.toBe(await raisedSurface(page));
      release();
    });
  });
}
