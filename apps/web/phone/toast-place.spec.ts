import {
  configureClientTaskRoute,
  createClientTaskRoute,
  getClientSettingsRoute,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { OWNER_KEYS } from '../test/board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { DIRECTORY_REPO } from '../test/task-world.js';
import { PhoneWorld, serve, unlock, chooseProjectStarting, chooseEpicStarting } from './world.js';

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

const settled = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

const toastSentence = async (page: Page): Promise<string> =>
  (await toastOf(page).locator('.rumo-notice-text').innerText()).trim();

const lineSaying = (page: Page, sentence: string): Promise<Box> =>
  page.evaluate((message) => {
    const stack = document.querySelector('.rumo-toasts');
    const same = [...document.body.querySelectorAll('*')].filter(
      (element) =>
        !stack?.contains(element) &&
        !element.contains(stack) &&
        element.textContent.trim() === message,
    );
    const line = same.find((element) => !same.some((o) => o !== element && element.contains(o)));
    if (line === undefined) throw new Error('no line says the sentence');
    const { x, y, width, height } = line.getBoundingClientRect();
    return { x, y, width, height };
  }, sentence);

const EPIC = '55555555-5555-4555-8555-555555555551';

async function epicWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'A project', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC, projectId: PROJECT_ALPHA, name: 'Go live soon', icon: '🚀', closed: false },
  ];
  await world.seed({
    id: 'in-epic',
    title: 'In the epic',
    status: 'todo',
    overrides: { projectId: PROJECT_ALPHA, epicId: EPIC },
  });
  return world;
}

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

async function refuseLastBacklogMove(page: Page): Promise<void> {
  const world = await baseWorld();
  for (let index = 0; index < 12; index += 1) {
    await world.seed({ id: `b${index}`, title: `Parked task ${index}`, status: 'backlog' });
  }
  world.refusedMoves = 'The task changed.';
  await start(page, world, '/list?status=backlog');
  const moves = page.getByRole('button', { name: /Move to Todo/ });
  await expect(moves.first()).toBeVisible();
  await moves.last().scrollIntoViewIfNeeded();
  await moves.last().click();
  await expect(toastOf(page)).toBeVisible();
  await settled(page);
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
      await start(page, world, '/tasks/plain?tab=details');
      await page.getByRole('switch', { name: 'Agent may mark it done' }).focus();
      await page.keyboard.press('Space');

      await expect(toastOf(page)).toContainText('Not saved. Try again.');
      const toast = await boxOf(toastOf(page));
      const header = await boxOf(page.locator('header.rumo-header'));
      expect(Math.abs(toast.y - (header.height + GAP))).toBeLessThanOrEqual(1);
    });

    for (const width of [375, 768]) {
      test(`[web-513] at ${width} px the toast of a refused move leaves the error line of the task in view${tag}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 812 });
        const world = await baseWorld();
        await world.seed({
          id: 'plain',
          title: 'Rewrite the copy of the sign-in page so that it talks about passkeys',
          status: 'backlog',
        });
        world.refusedMoves = 'The task changed.';
        await start(page, world, '/tasks/plain');
        await page.getByRole('button', { name: 'Move to Todo' }).click();

        await expect(toastOf(page)).toContainText('The task could not be moved.');
        const line = page.locator('.rumo-task-error');
        await expect(line).toContainText('The task could not be moved.');
        await expect
          .poll(async () => overlap(await boxOf(toastOf(page)), await boxOf(line)))
          .toBe(false);
      });
    }

    test(`[web-230] the task page switch keeps focus after a failed save${tag}`, async ({
      page,
    }) => {
      const world = await baseWorld();
      await world.seed({ id: 'plain', title: 'Plain task', status: 'todo' });
      world.failCommand = configureClientTaskRoute.path;
      await start(page, world, '/tasks/plain?tab=details');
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

    test(`[web-376] a refused Add passkey puts the toast at the bottom, clear of the Name field and the line${tag}`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const container = (
          globalThis as { CredentialsContainer?: { prototype: { create: unknown } } }
        ).CredentialsContainer;
        if (container !== undefined) {
          container.prototype.create = () =>
            Promise.reject(new DOMException('no', 'SecurityError'));
        }
      });
      await start(page, await baseWorld(), '/settings/devices');
      const add = page.getByRole('button', { name: 'Add passkey' }).first();
      await expect(add).toBeVisible();
      test.skip(await add.isDisabled(), 'this engine offers no WebAuthn');
      await add.click();
      const dialog = page.getByRole('dialog');
      const field = dialog.getByRole('textbox', { name: 'Name' });
      await field.fill('Laptop');
      await dialog.getByRole('button', { name: 'Add passkey' }).click();

      await expect(toastOf(page)).toBeVisible();
      await settled(page);
      const sentence = await toastSentence(page);
      const toast = await boxOf(toastOf(page));
      const line = await lineSaying(page, sentence);
      const bar = await boxOf(page.locator('.rumo-phone-nav'));
      expect(overlap(toast, await boxOf(field))).toBe(false);
      expect(overlap(toast, line)).toBe(false);
      expect(Math.abs(bar.y - (toast.y + toast.height) - GAP)).toBeLessThanOrEqual(1);
    });

    test(`[web-376] a refused epic rename puts the toast clear of the field and the line${tag}`, async ({
      page,
    }) => {
      const world = await epicWorld();
      await start(page, world);
      await chooseProjectStarting(page, 'A project');
      await chooseEpicStarting(page, 'Go live soon');
      await page
        .getByRole('region', { name: 'Chosen epic' })
        .getByRole('button', { name: 'Rename' })
        .click();
      const line = page.getByRole('region', { name: 'Chosen epic' });
      const field = line.getByRole('textbox', { name: 'Epic name' });
      await expect(field).toBeFocused();
      world.failEpicWrites = true;
      await field.fill('Go live');
      await field.press('Enter');

      await expect(toastOf(page)).toBeVisible();
      await settled(page);
      const sentence = await toastSentence(page);
      const toast = await boxOf(toastOf(page));
      expect(overlap(toast, await boxOf(field))).toBe(false);
      expect(overlap(toast, await lineSaying(page, sentence))).toBe(false);
    });

    test(`[web-376] a refused move on Backlog's last row puts the toast under the header, clear of the line${tag}`, async ({
      page,
    }) => {
      await refuseLastBacklogMove(page);
      const sentence = await toastSentence(page);
      const toast = await boxOf(toastOf(page));
      const header = await boxOf(page.locator('header.rumo-header'));
      expect(Math.abs(toast.y - (header.height + GAP))).toBeLessThanOrEqual(1);
      expect(overlap(toast, await lineSaying(page, sentence))).toBe(false);
    });

    test(`[web-376] the toast keeps its slot when the sheet that raised it closes${tag}`, async ({
      page,
    }) => {
      const world = await epicWorld();
      await start(page, world);
      await chooseProjectStarting(page, 'A project');
      await chooseEpicStarting(page, 'Go live soon');
      await page
        .getByRole('region', { name: 'Chosen epic' })
        .getByRole('button', { name: 'Delete' })
        .click();
      const dialog = page.getByRole('dialog', { name: 'Delete epic' });
      world.failEpicWrites = true;
      await dialog.getByRole('button', { name: 'Delete epic' }).click();

      await expect(toastOf(page)).toBeVisible();
      await settled(page);
      const open = await boxOf(toastOf(page));
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      await settled(page);
      await expect(toastOf(page)).toBeVisible();
      expect(await boxOf(toastOf(page))).toEqual(open);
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
      await start(page, world, '/tasks/plain?tab=details');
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
