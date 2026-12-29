import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import {
  PhoneWorld,
  chooseEpic,
  chooseProject,
  closeScope,
  openScope,
  scopeMenu,
  scopePill,
  serve,
  unlock,
} from './world.js';

const PROJECT = '77777777-7777-4777-8777-777777777771';
const EPIC = '55555555-5555-4555-8555-555555555551';
const PROJECT_NAME = 'A project name of exactly forty letters!';
const EPIC_NAME = 'An epic name that is forty letters long!';

const extraProject = (at: number): string =>
  `77777777-7777-4777-8777-${String(at).padStart(12, '0')}`;

const EMPTY_PROJECT_NAME = 'A side project with no task in it';

async function start(page: Page, width: number, many = 0, busy = 0): Promise<void> {
  const world = new PhoneWorld();
  world.features = ['projects', 'epics', 'epics-without-task'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT, name: PROJECT_NAME, icon: '🌱', isDefault: false },
    { id: extraProject(999), name: EMPTY_PROJECT_NAME, icon: null, isDefault: false },
    ...Array.from({ length: many }, (_, at) => ({
      id: extraProject(at),
      name: `Side ${at + 10}`,
      icon: null,
      isDefault: false,
    })),
  ]);
  world.epicRows = [
    { id: EPIC, projectId: PROJECT, name: EPIC_NAME, icon: null, closed: false },
    ...[1, 2].map((at) => ({
      id: `66666666-6666-4666-8666-66666666666${at}`,
      projectId: PROJECT,
      name: `Done step ${at}`,
      icon: null,
      closed: true,
    })),
    ...Array.from({ length: many }, (_, at) => ({
      id: `55555555-5555-4555-8555-${String(at).padStart(12, '0')}`,
      projectId: extraProject(0),
      name: `Step ${at + 10}`,
      icon: null,
      closed: false,
    })),
  ];
  await world.seed({
    id: 'one',
    title: 'Scoped chore',
    status: 'todo',
    overrides: { projectId: PROJECT, epicId: EPIC },
  });
  for (let at = 0; at < busy; at += 1) {
    await world.seed({ id: `ask-${at}`, title: `Answer me ${at}`, status: 'needs-me' });
    await world.seed({
      id: `idea-${at}`,
      title: `A proposal ${at}`,
      status: 'backlog',
      overrides: { proposed: true, createdBy: 'agent' },
    });
  }
  await page.setViewportSize({ width, height: 812 });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

const useFallbackFonts = (page: Page) =>
  page.addStyleTag({ content: "* { font-family: Arial, 'Liberation Sans' !important; }" });

async function chooseBoth(page: Page): Promise<void> {
  await chooseProject(page, PROJECT_NAME);
  await chooseEpic(page, EPIC_NAME);
}

for (const width of [375, 768, 1280]) {
  test(`[web-550] at ${width} px a long project and epic shorten inside the pill and leave New task on the row`, async ({
    page,
  }) => {
    await start(page, width);
    await chooseBoth(page);

    const pill = scopePill(page);
    await expect(pill).toHaveAccessibleName(
      `Scope: ${new URL(page.url()).host}, ${PROJECT_NAME}, ${EPIC_NAME}`,
    );
    const projectText = pill.locator('[data-level="project"] .rumo-scope-text');
    expect((await projectText.boundingBox())?.width).toBeGreaterThanOrEqual(10);
    const newTask = page.locator('header').getByRole('button', { name: 'New task' });
    const [pillBox, buttonBox] = await Promise.all([pill.boundingBox(), newTask.boundingBox()]);
    expect((pillBox?.x ?? 0) + (pillBox?.width ?? 0)).toBeLessThanOrEqual(buttonBox?.x ?? 0);
    expect((buttonBox?.x ?? 0) + (buttonBox?.width ?? 0)).toBeLessThanOrEqual(width);
    expect((await page.locator('header').boundingBox())?.height).toBeLessThan(70);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

const lastRead = (page: Page): Locator => page.getByTitle(/^Rumo last read the server at /);

const sidewaysScroll = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('[web-625] at 375 px the time of the last read is one line above the Board and the List', async ({
  page,
}) => {
  await start(page, 375);

  for (const [path, below] of [
    ['/', page.locator('.rumo-jumps')],
    ['/list', page.locator('.rumo-list-chips')],
  ] as const) {
    if (path !== '/') {
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link', { name: 'List' })
        .click();
    }
    await expect(lastRead(page)).toHaveText(/^Up to date · \d/);
    await expect(lastRead(page)).toHaveCount(1);
    await expect(page.locator('header').getByTitle(/^Rumo last read/)).toHaveCount(0);
    const [line, next] = await Promise.all([lastRead(page).boundingBox(), below.boundingBox()]);
    expect((line?.y ?? 0) + (line?.height ?? 0)).toBeLessThanOrEqual(next?.y ?? 0);
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
  }
});

test('[web-625] at 1280 px with no scope chosen the words and the time both show @desktop', async ({
  page,
}) => {
  await start(page, 1280);

  const words = page.locator('header .rumo-last-read-words');
  await expect(words).toHaveText(/^Up to date/);
  expect((await words.boundingBox())?.width).toBeGreaterThan(20);
});

for (const width of [768, 1200]) {
  test(`[web-625] at ${width} px the time of the last read leaves a long scope and New task on the row`, async ({
    page,
  }) => {
    await start(page, width);
    await chooseBoth(page);

    const header = page.locator('header');
    const read = lastRead(page);
    await expect(read).toHaveText(/^Up to date · \d/);
    await expect(read.locator('time')).toBeVisible();
    const newTask = header.getByRole('button', { name: 'New task' });
    const [pillBox, readBox, buttonBox] = await Promise.all([
      scopePill(page).boundingBox(),
      read.boundingBox(),
      newTask.boundingBox(),
    ]);
    expect((pillBox?.x ?? 0) + (pillBox?.width ?? 0)).toBeLessThanOrEqual(readBox?.x ?? 0);
    expect((readBox?.x ?? 0) + (readBox?.width ?? 0)).toBeLessThanOrEqual(buttonBox?.x ?? 0);
    expect((buttonBox?.x ?? 0) + (buttonBox?.width ?? 0)).toBeLessThanOrEqual(width);
    expect((await header.boundingBox())?.height).toBeLessThan(70);
    expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
  });
}

test('[web-553] at desktop width the keyboard walks the columns and Escape returns focus to the pill', async ({
  page,
}) => {
  await start(page, 1280);
  await chooseProject(page, PROJECT_NAME);
  await expect(scopePill(page)).toBeFocused();

  await page.keyboard.press('Enter');
  const menu = scopeMenu(page);
  await expect(menu.getByRole('button', { name: new RegExp(`^${PROJECT_NAME}`) })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(menu.getByRole('button', { name: 'All epics' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(scopePill(page)).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(scopePill(page)).toBeFocused();
});

test('[web-553] a press outside closes the menu without pulling focus back to the pill', async ({
  page,
}) => {
  await start(page, 1280);
  await openScope(page);
  await page.mouse.click(1200, 600);
  await expect(scopeMenu(page)).toHaveCount(0);
  await expect(scopePill(page)).not.toBeFocused();
});

test('[web-560] on a phone the sheet has 44 px rows and returns focus to the pill however it ends', async ({
  page,
}) => {
  await start(page, 375);
  const menu = await openScope(page);
  const rows = menu.locator('[data-scope-item]');
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) {
    expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await menu.getByRole('button', { name: 'Close dialog' }).click();
  await expect(menu).toHaveCount(0);
  await expect(scopePill(page)).toBeFocused();

  await chooseBoth(page);
  await expect(scopePill(page)).toBeFocused();
});

test('[web-556] the Account page takes no card styling from another screen', async ({ page }) => {
  await start(page, 375);
  await page.goto('/more');
  const heading = page.getByRole('heading', { level: 1, name: 'Account' });
  await expect(heading).toBeVisible();
  const border = await heading.evaluate(
    (element) => getComputedStyle(element.parentElement as Element).borderTopWidth,
  );
  expect(border).toBe('0px');
});

test('[web-560] on a phone a chosen project brings its epics to the top, and the sheet opens away from the edges', async ({
  page,
}) => {
  await start(page, 375, 20);
  let menu = await openScope(page);
  const headerBottom = async (): Promise<number> => {
    const box = await menu
      .page()
      .getByRole('dialog', { name: 'Scope' })
      .locator('header')
      .boundingBox();
    return (box?.y ?? 0) + (box?.height ?? 0);
  };
  await menu.getByRole('button', { name: /^Side 10(,|$)/ }).click();
  const column = menu.getByRole('region', { name: 'Epic · Side 10' });
  await expect(menu.getByRole('button', { name: 'All epics' })).toBeFocused();
  expect(Math.abs(((await column.boundingBox())?.y ?? 0) - (await headerBottom()))).toBeLessThan(4);

  await menu.getByRole('button', { name: new RegExp(`^${PROJECT_NAME}`) }).click();
  await expect(menu.getByRole('button', { name: 'All epics' })).toBeFocused();
  const short = menu.getByRole('region', { name: `Epic · ${PROJECT_NAME}` });
  expect(Math.abs(((await short.boundingBox())?.y ?? 0) - (await headerBottom()))).toBeLessThan(4);

  await menu.getByRole('button', { name: 'Close dialog' }).click();
  await expect(menu).toHaveCount(0);
  await chooseProject(page, 'Side 22');
  menu = await openScope(page);
  const current = menu.getByRole('button', { name: /^Side 22(,|$)/ });
  await expect(current).toBeFocused();
  const row = await current.boundingBox();
  expect(row?.y ?? 0).toBeGreaterThan((await headerBottom()) + 44);
  expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThan(812 - 44);
});

for (const width of [375, 1280]) {
  test(`[web-563] at ${width} px c with the scope menu open closes it and starts a task in the prompt`, async ({
    page,
  }) => {
    await start(page, width);
    const menu = await openScope(page);
    await expect(menu.locator('[data-scope-item]:focus')).toHaveCount(1);
    await page.keyboard.press('c');

    const dialog = page.getByRole('dialog', { name: 'New task' });
    await expect(dialog.getByRole('textbox', { name: 'Prompt' })).toBeFocused();
    await expect(menu).toHaveCount(0);
    await expect(dialog.getByRole('textbox', { name: 'Prompt' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(scopePill(page)).toBeFocused();
  });
}

test('[web-560] on a phone a key pressed as the sheet opens is not undone', async ({ page }) => {
  await start(page, 375);
  await scopePill(page).focus();
  await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('ArrowDown')]);
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  await expect(scopeMenu(page).getByRole('button', { name: /^Default(,|$)/ })).toBeFocused();
});

test('[web-564] a name takes two lines before it is cut, and All projects is never cut', async ({
  page,
}) => {
  await start(page, 1280);
  const menu = await openScope(page);
  const projects = menu.getByRole('region', { name: 'Project' });
  const long = projects.getByRole('button', { name: new RegExp(`^${PROJECT_NAME}`) });
  await expect(long).toHaveAttribute('title', PROJECT_NAME);
  const size = (row: Locator) =>
    row.locator('.rumo-scope-name').evaluate((name) => ({
      lines: name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight),
      cut: name.scrollWidth > name.clientWidth,
    }));
  expect((await size(long)).lines).toBeGreaterThan(1.5);
  expect((await size(projects.getByRole('button', { name: /^All projects/ }))).cut).toBe(false);

  const width = (await projects.boundingBox())?.width ?? 0;
  expect(width).toBeGreaterThanOrEqual(240);
  expect(width).toBeLessThanOrEqual(280);
});

test('[web-564] the counts of a short name stay beside it', async ({ page }) => {
  await start(page, 1280, 0, 1);
  await useFallbackFonts(page);
  await chooseProject(page, 'Default');
  const menu = await openScope(page);
  const row = menu.getByRole('button', { name: /^Default,/ });
  await expect(row).toHaveAttribute('aria-current', 'true');
  expect((await row.boundingBox())?.height).toBeLessThan(40);
});

for (const width of [768, 1280]) {
  test(`[web-564] at ${width} px the counts of All projects stay on its line, so the list does not move`, async ({
    page,
  }) => {
    await start(page, width, 0, 12);
    await useFallbackFonts(page);
    const menu = await openScope(page);
    const row = menu.getByRole('button', { name: /^All projects,/ });
    await expect(row).toHaveAttribute('aria-current', 'true');
    const centre = (part: string) =>
      row
        .locator(part)
        .boundingBox()
        .then((box) => (box === null ? 0 : box.y + box.height / 2));
    expect(
      Math.abs((await centre('.rumo-scope-name')) - (await centre('.rumo-scope-marks'))),
    ).toBeLessThan(2);
  });
}

test('[web-564] a check alone beside a long name sits on its first line', async ({ page }) => {
  await start(page, 1280);
  await chooseProject(page, EMPTY_PROJECT_NAME);
  const menu = await openScope(page);
  const row = menu.getByRole('button', { name: EMPTY_PROJECT_NAME });
  await expect(row).toHaveAttribute('aria-current', 'true');
  const name = await row.locator('.rumo-scope-name').boundingBox();
  const check = await row.locator('.rumo-scope-marks svg').boundingBox();
  if (name === null || check === null) throw new Error('the row is not on screen');
  expect(name.height).toBeGreaterThan(30);
  expect(check.y + check.height / 2).toBeLessThan(name.y + name.height / 2);
});

for (const width of [375, 768, 1280]) {
  test(`[web-564] at ${width} px a mark alone sits at the middle of a one-line row`, async ({
    page,
  }) => {
    await start(page, width);
    const offCentre = async (row: Locator) => {
      const name = await row.locator('.rumo-scope-name').boundingBox();
      const mark = await row.locator('.rumo-scope-marks svg').boundingBox();
      if (name === null || mark === null) throw new Error('the row is not on screen');
      return Math.abs(name.y + name.height / 2 - (mark.y + mark.height / 2));
    };
    await chooseProject(page, 'Default');
    let menu = await openScope(page);
    const chosen = menu.getByRole('button', { name: 'Default', exact: true });
    await expect(chosen).toHaveAttribute('aria-current', 'true');
    await expect(async () => expect(await offCentre(chosen)).toBeLessThan(2)).toPass({
      timeout: 2_000,
    });
    await closeScope(page);
    await chooseProject(page, PROJECT_NAME);
    menu = await openScope(page);
    const closed = menu.getByRole('button', { name: 'Closed · 2' });
    await expect(async () => expect(await offCentre(closed)).toBeLessThan(2)).toPass({
      timeout: 2_000,
    });
  });
}
