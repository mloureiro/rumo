import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import {
  PhoneWorld,
  closeServers,
  openServers,
  openServersDialogFromGate,
  serve,
  serveOther,
  unlock,
  scopePill,
  openScope,
  closeScope,
} from './world.js';

const B_ORIGIN = 'https://b.example';

async function worldWith(title: string): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.seed({ id: 'only', title, status: 'todo' });
  return world;
}

const card = (page: Page, title: string) => page.getByRole('article').filter({ hasText: title });

async function addServerB(page: Page): Promise<void> {
  await openServers(page);
  await expect(page.getByRole('list', { name: /servers/i })).toBeVisible();
  await page.getByRole('button', { name: /^add server$/i }).click();
  const dialog = page.getByRole('dialog', { name: /^add server$/i });
  await expect(dialog.getByLabel(/^name$/i)).toBeFocused();
  await dialog.getByLabel(/^name$/i).fill('Server B');
  await dialog.getByLabel(/^address$/i).fill(B_ORIGIN);
  await dialog.getByRole('button', { name: /^add( server)?$/i }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .getByRole('list', { name: /servers/i })
      .getByRole('listitem')
      .filter({ hasText: 'Server B' }),
  ).toBeVisible();
}

test.describe('several servers', () => {
  test('[web-085] one server is unlocked while the other asks for its passphrase @desktop', async ({
    page,
  }) => {
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    await page.goto('/');
    await unlock(page);
    await expect(card(page, 'Task on A')).toBeVisible();

    await addServerB(page);
    await closeServers(page);
    await expect(page.getByLabel(/passphrase/i).first()).toBeVisible();
    await expect(card(page, 'Task on A')).toBeVisible();
    await unlock(page);
    await expect(card(page, 'Task on B')).toBeVisible();
    await expect(card(page, 'Task on B')).toContainText('Server B');
    await expect(card(page, 'Task on A')).toContainText('127.0.0.1');
  });

  test('[web-086] the board shows one server at a time through the scope menu @desktop', async ({
    page,
  }) => {
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    await page.goto('/');
    await unlock(page);
    await addServerB(page);
    await closeServers(page);
    await unlock(page);
    await expect(card(page, 'Task on B')).toBeVisible();

    const menu = await openScope(page);
    const servers = menu.getByRole('region', { name: 'Server' });
    await servers.getByRole('button', { name: /^Server B/ }).click();
    await closeScope(page);
    await expect(card(page, 'Task on B')).toBeVisible();
    await expect(card(page, 'Task on A')).toHaveCount(0);
    await openScope(page);
    await servers.getByRole('button', { name: /^All servers/ }).click();
    await closeScope(page);
    await expect(card(page, 'Task on A')).toBeVisible();
  });

  test('[web-095] Remove is a button in the row, is confirmed in the row and deletes that namespace @desktop', async ({
    page,
  }) => {
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    await page.goto('/');
    await unlock(page);
    await addServerB(page);
    await closeServers(page);
    await unlock(page);
    await expect(card(page, 'Task on B')).toBeVisible();

    const entries = await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('ab:servers') ?? '[]') as { id: string; name: string }[],
    );
    const idB = entries.find((entry) => entry.name === 'Server B')?.id ?? '';
    await openServers(page);
    const row = page
      .getByRole('list', { name: /servers/i })
      .getByRole('listitem')
      .filter({ hasText: 'Server B' });
    await row.getByRole('button', { name: 'Remove Server B' }).click();
    const confirm = row.getByRole('button', { name: 'Confirm remove Server B' });
    await expect(confirm).toBeVisible();
    await page.getByRole('button', { name: /^add server$/i }).focus();
    await expect(confirm).toBeHidden();
    await row.getByRole('button', { name: 'Remove Server B' }).click();
    await row.getByRole('button', { name: 'Confirm remove Server B' }).click();
    await expect(row).toHaveCount(0);
    const databases = await page.evaluate(async () =>
      (await indexedDB.databases()).map((entry) => entry.name),
    );
    expect(databases).not.toContain(`rumo:${idB}`);
    await closeServers(page);
    await expect(card(page, 'Task on B')).toHaveCount(0);
    await expect(card(page, 'Task on A')).toBeVisible();
  });

  test('[web-550] the header keeps one row at 375 with two servers, the scope pill beside New task', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    await page.goto('/');
    await unlock(page);
    await addServerB(page);
    await closeServers(page);
    await unlock(page);
    await expect(card(page, 'Task on B')).toBeVisible();

    const pill = scopePill(page);
    const newTask = page.getByRole('button', { name: /^new task$/i });
    await expect(pill).toHaveAccessibleName('Scope: All servers, All projects');
    const boxes = await Promise.all([pill, newTask].map((control) => control.boundingBox()));
    for (const box of boxes) expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs((boxes[0]?.y ?? 0) - (boxes[1]?.y ?? 0))).toBeLessThanOrEqual(8);
    expect((boxes[0]?.x ?? 0) + (boxes[0]?.width ?? 0)).toBeLessThanOrEqual(boxes[1]?.x ?? 0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('[web-136] a row is one line and Remove stays put while Test runs @desktop', async ({
    page,
  }) => {
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    await page.goto('/');
    await unlock(page);
    await addServerB(page);

    const row = serverRow(page, 'Server B');
    const name = await boxOf(row.getByText('Server B', { exact: true }));
    const open = await boxOf(row.getByRole('button', { name: 'Open Server B' }));
    expect(open.y).toBeLessThan(name.y + name.height);
    expect(name.y).toBeLessThan(open.y + open.height);

    const removeButton = row.getByRole('button', { name: 'Remove Server B' });
    const before = (await boxOf(removeButton)).x;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${B_ORIGIN}/api/version`, async (route) => {
      await held;
      await route.fallback();
    });
    const testButton = row.getByRole('button', { name: 'Test Server B' });
    await testButton.click();
    await expect(testButton).toHaveText('Testing…');
    expect((await boxOf(removeButton)).x).toBeCloseTo(before, 1);
    release();
    await expect(testButton).toHaveText('Test');
  });

  test('[web-136] at 768 px a row is one line and every control of both dialogs is at least 44 px @desktop', async ({
    page,
  }) => {
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    await page.setViewportSize({ width: 768, height: 1024 });
    const dialog = await openServersDialogFromGate(page);
    await addServerNamed(page, 'Server B', B_ORIGIN);

    const row = serverRow(page, 'Server B');
    const name = await boxOf(row.getByText('Server B', { exact: true }));
    const open = await boxOf(row.getByRole('button', { name: 'Open Server B' }));
    expect(open.y).toBeLessThan(name.y + name.height);
    expect(name.y).toBeLessThan(open.y + open.height);
    await expectTouchTargets(dialog);

    await dialog.getByRole('button', { name: 'Add server' }).click();
    const add = page.getByRole('dialog', { name: 'Add server' });
    await expect(add.getByLabel('Name')).toBeFocused();
    await expectTouchTargets(add);
  });

  test('[web-136] the buttons of a row stay where they are when its server answers', async ({
    page,
  }) => {
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    let answer = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.context().route(`${B_ORIGIN}/api/version`, async (route) => {
      await held;
      await route.fallback();
    });
    await openServersDialogFromGate(page);
    await addServerNamed(page, 'Server B', B_ORIGIN);
    const row = serverRow(page, 'b.example');
    const open = row.getByRole('button', { name: 'Open Server B' });
    await expect(open).toBeVisible();
    await expect(row.getByText('Online')).toHaveCount(0);
    const before = await boxOf(open);

    answer();
    await expect(row.getByText('No sign-in needed')).toBeVisible();

    expect((await boxOf(open)).y).toBe(before.y);
  });

  test('[web-136] both dialogs fill the phone and a row keeps one action line of 44 px controls', async ({
    page,
  }) => {
    await serve(page.context(), await worldWith('Task on A'));
    await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
    const viewport = page.viewportSize()?.width ?? 0;
    const dialog = await openServersDialogFromGate(page);
    await addServerNamed(page, 'Server B', B_ORIGIN);
    expect((await boxOf(dialog)).width).toBeCloseTo(viewport, 0);
    const row = serverRow(page, 'b.example');
    await expect(row.getByText('No sign-in needed')).toBeVisible();
    const actions = [
      await boxOf(row.getByRole('button', { name: 'Remove Server B' })),
      await boxOf(row.getByRole('button', { name: 'Rename Server B' })),
      await boxOf(row.getByRole('button', { name: 'Test Server B' })),
      await boxOf(row.getByRole('button', { name: 'Open Server B' })),
    ];
    for (const [index, box] of actions.entries()) {
      const next = actions[index + 1];
      if (next === undefined) continue;
      expect(next.x).toBeGreaterThan(box.x);
      expect(Math.abs(next.y - box.y)).toBeLessThanOrEqual(2);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await expectTouchTargets(dialog);

    await row.getByRole('button', { name: 'Rename Server B' }).click();
    await expectTouchTargets(dialog);
    await row.getByRole('button', { name: 'Cancel' }).click();
    await row.getByRole('button', { name: 'Remove Server B' }).click();
    await expectTouchTargets(dialog);
    await row.getByRole('button', { name: 'Confirm remove Server B' }).click();
    await expect(dialog.getByRole('button', { name: /^Dismiss message 1$/ })).toBeVisible();
    await expectTouchTargets(dialog);

    await dialog.getByRole('button', { name: 'Add server' }).click();
    const add = page.getByRole('dialog', { name: 'Add server' });
    await expect(add.getByLabel('Name')).toBeFocused();
    expect((await boxOf(add)).width).toBeCloseTo(viewport, 0);
    await expectTouchTargets(add);
    await add.getByRole('button', { name: 'Add server', exact: true }).click();
    await expect(add.getByRole('alert')).toBeVisible();
    await expectTouchTargets(add);
  });
});

const C_ORIGIN = 'https://c.example';

async function addServerNamed(page: Page, name: string, origin: string): Promise<void> {
  await page.getByRole('button', { name: /^add server$/i }).click();
  const dialog = page.getByRole('dialog', { name: /^add server$/i });
  await expect(dialog.getByLabel(/^name$/i)).toBeFocused();
  await dialog.getByLabel(/^name$/i).fill(name);
  await dialog.getByLabel(/^address$/i).fill(origin);
  await dialog.getByRole('button', { name: /^add( server)?$/i }).click();
  await expect(dialog).toBeHidden();
  await expect(serverRow(page, name)).toBeVisible();
}

async function removeServerNamed(page: Page, name: string): Promise<void> {
  const row = serverRow(page, name);
  await row.getByRole('button', { name: `Remove ${name}` }).click();
  await row.getByRole('button', { name: `Confirm remove ${name}` }).click();
  await expect(row).toHaveCount(0);
}

const focusedNoticeText = (page: Page): Promise<string | null | undefined> =>
  page.evaluate(() => document.activeElement?.closest('[data-tone]')?.textContent);

test.describe('Dismiss in the Servers dialog', () => {
  for (const tag of ['', ' @desktop']) {
    test(`[web-312] Enter on Dismiss moves focus to the next message's Dismiss and then to the dialog heading${tag}`, async ({
      page,
    }) => {
      await serve(page.context(), await worldWith('Task on A'));
      await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
      await serveOther(page.context(), C_ORIGIN, await worldWith('Task on C'));
      await openServersDialogFromGate(page);
      await addServerNamed(page, 'Server B', B_ORIGIN);
      await addServerNamed(page, 'Server C', C_ORIGIN);
      await removeServerNamed(page, 'Server B');
      await removeServerNamed(page, 'Server C');

      await page.getByRole('button', { name: 'Dismiss message 1' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Dismiss message 1' })).toBeFocused();
      expect(await focusedNoticeText(page)).toContain('Removed Server C.');

      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: /^Dismiss message/ })).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.textContent))
        .toBe('Servers');
      await expect(page.getByRole('dialog', { name: 'Servers' })).toBeVisible();
    });

    test(`[web-312] a Dismiss pressed before the dialog has painted another message still hands its focus to that one${tag}`, async ({
      page,
    }) => {
      await serve(page.context(), await worldWith('Task on A'));
      await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
      await serveOther(page.context(), C_ORIGIN, await worldWith('Task on C'));
      await openServersDialogFromGate(page);
      await addServerNamed(page, 'Server B', B_ORIGIN);
      await addServerNamed(page, 'Server C', C_ORIGIN);
      await removeServerNamed(page, 'Server B');
      await serverRow(page, 'Server C').getByRole('button', { name: 'Remove Server C' }).click();

      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const observer = new MutationObserver(() => {
              if (!document.body.textContent.includes('Removed Server C.')) return;
              observer.disconnect();
              const first = document.querySelector<HTMLElement>('[aria-label="Dismiss message 1"]');
              first?.focus();
              first?.click();
              resolve();
            });
            observer.observe(document.body, { childList: true, subtree: true });
            document.querySelector<HTMLElement>('[aria-label="Confirm remove Server C"]')?.click();
          }),
      );

      await expect(page.getByRole('button', { name: /^Dismiss message/ })).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Dismiss message 1' })).toBeFocused();
      expect(await focusedNoticeText(page)).toContain('Removed Server C.');
    });
  }
});

function serverRow(page: Page, name: string) {
  return page
    .getByRole('list', { name: /servers/i })
    .getByRole('listitem')
    .filter({ hasText: name });
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('the element has no box');
  return box;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function expectTouchTargets(dialog: Locator): Promise<void> {
  const controls = await dialog.evaluate((element) =>
    Array.from(element.querySelectorAll('button, input:not([type="hidden"])'))
      .map((control) => ({
        name: control.getAttribute('aria-label') ?? control.textContent ?? '',
        rect: control.getBoundingClientRect(),
      }))
      .filter((control) => control.rect.width > 0 && control.rect.height > 0)
      .map((control) => ({
        name: control.name,
        width: control.rect.width,
        height: control.rect.height,
      })),
  );
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) {
    expect(control.height, `${control.name} height`).toBeGreaterThanOrEqual(43.5);
    if (/^(Rename|Close)/.test(control.name))
      expect(control.width, `${control.name} width`).toBeGreaterThanOrEqual(43.5);
  }
}

test('[web-538] at 375 a Servers row keeps its buttons on one line', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await serve(page.context(), await worldWith('Task on A'));
  await serveOther(page.context(), B_ORIGIN, await worldWith('Task on B'));
  await page.goto('/');
  await unlock(page);
  await addServerB(page);

  const rows = page.getByRole('list', { name: /servers/i }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  for (const row of await rows.all()) {
    await expect(row.getByRole('button', { name: /^Test / })).toBeEnabled();
    const tops = await row
      .locator('.rumo-servers-actions button')
      .evaluateAll((buttons) =>
        buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      );
    expect(tops.length).toBeGreaterThanOrEqual(3);
    expect(new Set(tops).size).toBe(1);
  }
});

test.describe('no server', () => {
  test('[web-548] with no server the first screen offers Add server and opens its dialog', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => localStorage.setItem('ab:servers', '[]'));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'No servers yet' })).toBeVisible();
    await expect(page.getByText('Add one to get started.')).toBeVisible();
    await page.getByRole('button', { name: 'Add server' }).click();
    await expect(page.getByRole('dialog', { name: 'Add server' })).toBeVisible();
  });

  test('[web-548] with no server Account opens from the bottom bar with Settings and Manage servers', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript(() => localStorage.setItem('ab:servers', '[]'));
    await page.goto('/');
    await page.getByRole('link', { name: 'Account', exact: true }).click();

    await expect(page.getByRole('main').getByRole('link', { name: 'Settings' })).toBeVisible();
    await expect(
      page
        .getByRole('main')
        .getByRole('link', { name: 'Manage servers' })
        .or(page.getByRole('main').getByRole('button', { name: 'Manage servers' })),
    ).toBeVisible();
  });
});
