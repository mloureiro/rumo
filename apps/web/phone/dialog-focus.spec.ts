import { createClientEpicRoute, createClientProjectRoute } from '@rumo/contract';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { SESSION } from '../test/task-world.js';
import {
  PhoneWorld,
  serve,
  unlock,
  chooseProject,
  openNewEpicFromScope,
  openNewProjectFromScope,
  scopePill,
} from './world.js';

async function start(page: Page, path: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  await world.seed({
    id: 't1',
    title: 'A task',
    status: 'todo',
    overrides: { sessionId: SESSION },
  });
  await serve(page.context(), world);
  await page.goto(path);
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function refuse(page: Page, path: string): Promise<void> {
  await page.context().route(`**${path}`, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'internal', message: 'The server failed.' } }),
    }),
  );
}

async function opened(page: Page, name: 'New project' | 'New epic in Alpha'): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  return dialog;
}

async function openFromHeader(page: Page): Promise<Locator> {
  await openNewProjectFromScope(page);
  return opened(page, 'New project');
}

async function endEveryWay(
  page: Page,
  open: () => Promise<Locator>,
  opener: Locator,
): Promise<void> {
  const ends = [
    async () => page.keyboard.press('Escape'),
    async (dialog: Locator) => dialog.getByRole('button', { name: 'Cancel' }).click(),
    async () => {
      await page.keyboard.type('Charlie');
      await page.keyboard.press('Enter');
    },
  ];
  for (const end of ends) {
    const dialog = await open();
    await end(dialog);
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  }
}

test.describe('New project returns focus', () => {
  test('[web-450] from the header, Escape, Cancel and a create each return focus to the scope pill @desktop', async ({
    page,
  }) => {
    await start(page, '/', 1280);
    await endEveryWay(page, () => openFromHeader(page), scopePill(page));
  });

  test('[web-450] from Settings, Escape, Cancel and a create each return focus to New project @desktop', async ({
    page,
  }) => {
    await start(page, '/settings/projects', 1280);
    const opener = page.getByRole('button', { name: 'New project' });
    await endEveryWay(
      page,
      async () => {
        await opener.click();
        return opened(page, 'New project');
      },
      opener,
    );
  });
});

async function expectLevelThroughRefusal(page: Page, dialog: Locator): Promise<void> {
  const offsets = () =>
    dialog.evaluate((node) => {
      const icon = node.querySelector('.rumo-new-task-icon')?.getBoundingClientRect();
      const input = node.querySelector('input')?.getBoundingClientRect();
      if (icon === undefined || input === undefined) return null;
      return Math.max(Math.abs(icon.top - input.top), Math.abs(icon.bottom - input.bottom));
    });
  await expect.poll(offsets).toBeLessThanOrEqual(1);
  await page.keyboard.type('Charlie');
  await page.keyboard.press('Enter');
  await expect(dialog.locator('.mantine-InputWrapper-error')).toBeVisible();
  await expect.poll(offsets).toBeLessThanOrEqual(1);
}

test.describe('the icon stays beside Name', () => {
  test('[web-451] at 375 px New project keeps the icon level with Name when a failure shows under it', async ({
    page,
  }) => {
    await start(page, '/', 375);
    await refuse(page, createClientProjectRoute.path);
    await expectLevelThroughRefusal(page, await openFromHeader(page));
  });

  test('[web-451] at desktop width New epic keeps the icon level with Name when a failure shows under it @desktop', async ({
    page,
  }) => {
    await start(page, '/', 1280);
    await refuse(page, createClientEpicRoute.path);
    await chooseProject(page, 'Alpha');
    await openNewEpicFromScope(page);
    await expectLevelThroughRefusal(page, await opened(page, 'New epic in Alpha'));
  });
});

async function openPicker(page: Page, button: Locator): Promise<Locator> {
  await button.click();
  const search = page.getByRole('textbox', { name: 'Search icons' });
  await expect(search).toBeVisible();
  await expect(page.locator('.mantine-Popover-dropdown :focus')).toHaveCount(1);
  return search;
}

test.describe('the icon picker returns focus', () => {
  test('[web-452] in New project, Escape closes only the picker, and Escape, a choice and a second press each focus its button @desktop', async ({
    page,
  }) => {
    await start(page, '/', 1280);
    const dialog = await openFromHeader(page);
    const button = dialog.locator('.rumo-new-task-icon');

    let search = await openPicker(page, button);
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(button).toBeFocused();

    search = await openPicker(page, button);
    await page.getByRole('textbox', { name: 'Other emoji' }).fill('🌱');
    await page.keyboard.press('Enter');
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();

    search = await openPicker(page, button);
    await button.click();
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('[web-452] on a task page, outside any dialog, Escape focuses the picker button @desktop', async ({
    page,
  }) => {
    await start(page, '/tasks/t1', 1280);
    const button = page.locator('.rumo-new-task-icon').first();
    const search = await openPicker(page, button);
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
    await expect(button).toBeFocused();
  });
});

async function closeBothWays(
  dialog: Locator,
  open: () => Promise<void>,
  opener: Locator,
  closer: Locator,
): Promise<void> {
  const ends = [async () => dialog.page().keyboard.press('Escape'), async () => closer.click()];
  for (const end of ends) {
    await open();
    await expect(dialog.locator(':focus'))
      .toHaveCount(1)
      .catch(async (cause: unknown) => {
        const page = dialog.page();
        const focus = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200));
        const state = `dialog open: ${await dialog.isVisible()}, page: ${page.url()}, focus on: ${focus}`;
        throw new Error(state, { cause });
      });
    await end();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  }
}

test.describe('a dialog returns focus to what opened it', () => {
  test('[web-454] New task opened from the header with the pointer returns focus to its button @desktop', async ({
    page,
  }) => {
    await start(page, '/', 1280);
    const opener = page.getByRole('button', { name: 'New task', exact: true });
    const dialog = page.getByRole('dialog', { name: 'New task' });
    await closeBothWays(
      dialog,
      () => opener.click(),
      opener,
      dialog.getByRole('button', { name: 'Cancel' }),
    );
  });

  test('[web-454] Delete account opened with the pointer returns focus to its button @desktop', async ({
    page,
  }) => {
    await start(page, '/settings/account', 1280);
    const opener = page.getByRole('button', { name: 'Delete account' });
    const dialog = page.getByRole('dialog', { name: 'Delete account?' });
    await closeBothWays(
      dialog,
      () => opener.click(),
      opener,
      dialog.getByRole('button', { name: 'Cancel' }),
    );
  });

  test('[web-455] at 375 px Edit prompt from the task menu returns focus to the menu button', async ({
    page,
  }) => {
    await start(page, '/tasks/t1', 375);
    const opener = page.getByRole('button', { name: 'Task actions menu' });
    const dialog = page.getByRole('dialog', { name: 'Edit prompt' });
    await closeBothWays(
      dialog,
      async () => {
        await opener.click();
        await page.getByRole('menuitem', { name: 'Edit prompt' }).click();
      },
      opener,
      dialog.getByRole('button', { name: 'Cancel' }),
    );
  });
});

test.describe('Discard changes? returns focus', () => {
  test('[web-456] staying returns focus to the pressed link, and leaving puts it at the page start @desktop', async ({
    page,
  }) => {
    await start(page, '/settings/titles', 1280);
    const settings = page.getByRole('navigation', { name: 'Settings' });
    await settings.getByRole('link', { name: /^Links/ }).click();
    await page.getByRole('button', { name: 'Add rule' }).click();
    await page.getByLabel('Pattern 1').fill('A-1');
    const link = settings.getByRole('link', { name: /Titles/ });
    const dialog = page.getByRole('dialog', { name: 'Discard changes?' });

    await closeBothWays(
      dialog,
      () => link.click(),
      link,
      dialog.getByRole('button', { name: 'Cancel' }),
    );

    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    await link.click();
    await expect(cancel).toBeFocused();
    await page.evaluate(() => {
      let pops = 0;
      window.addEventListener('popstate', () => {
        pops += 1;
        document.body.dataset.pops = String(pops);
      });
    });
    await page.goBack();
    await expect(page.locator('body')).toHaveAttribute('data-pops', '2');
    await expect(page).toHaveURL(/\/settings\/links$/);
    await cancel.click();
    await expect(dialog).toBeHidden();
    await expect(link).toBeFocused();

    await link.click();
    await dialog.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page).toHaveURL(/\/settings\/titles$/);
    await expect(page.locator('#page-start')).toBeFocused();
  });
});

interface Shape {
  readonly headLine: string;
  readonly footLine: string;
  readonly closeButtons: number;
  readonly labelGaps: readonly number[];
  readonly helpGaps: readonly number[];
}

const shapeOf = (dialog: Locator): Promise<Shape> =>
  dialog.evaluate((node) => {
    const lineOf = (selector: string, side: 'borderTopWidth' | 'borderBottomWidth'): string => {
      const part = node.querySelector(selector);
      return part === null ? 'missing' : getComputedStyle(part)[side];
    };
    const fields = [...node.querySelectorAll('.mantine-InputWrapper-root')].map((field) => ({
      label: field.querySelector('.mantine-InputWrapper-label')?.getBoundingClientRect(),
      input: field.querySelector('input, textarea')?.getBoundingClientRect(),
      help: field.querySelector('.mantine-InputWrapper-description')?.getBoundingClientRect(),
    }));
    return {
      headLine: lineOf('.mantine-Modal-header', 'borderBottomWidth'),
      footLine: lineOf('.rumo-dialog-foot', 'borderTopWidth'),
      closeButtons: node.querySelectorAll('.mantine-Modal-close').length,
      labelGaps: fields.flatMap(({ label, input }) =>
        label === undefined || input === undefined ? [] : [input.top - label.bottom],
      ),
      helpGaps: fields.flatMap(({ help, input }) =>
        help === undefined || input === undefined ? [] : [help.top - input.bottom],
      ),
    };
  });

const fromButton =
  (name: string) =>
  (page: Page): Promise<void> =>
    page.getByRole('main').getByRole('button', { name }).first().click();

const fromTaskMenu =
  (name: string) =>
  async (page: Page): Promise<void> => {
    await page.getByRole('button', { name: 'Task actions menu' }).click();
    await page.getByRole('menuitem', { name }).click();
  };

const SHAPED: readonly {
  readonly title: string;
  readonly path: string;
  readonly fields: number;
  readonly help: number;
  readonly closeButtons?: number;
  open(page: Page): Promise<void>;
}[] = [
  {
    title: 'Delete account?',
    path: '/settings/account',
    fields: 1,
    help: 1,
    open: fromButton('Delete account'),
  },
  {
    title: 'Add machine',
    path: '/settings/machines',
    fields: 1,
    help: 1,
    closeButtons: 1,
    open: fromButton('Add machine'),
  },
  {
    title: 'New project',
    path: '/settings/projects',
    fields: 1,
    help: 0,
    open: fromButton('New project'),
  },
  {
    title: 'Add server',
    path: '/settings/servers',
    fields: 2,
    help: 0,
    open: fromButton('Add server'),
  },
  {
    title: 'Edit prompt',
    path: '/tasks/t1',
    fields: 2,
    help: 0,
    open: fromTaskMenu('Edit prompt'),
  },
  { title: 'Fork', path: '/tasks/t1', fields: 2, help: 0, open: fromTaskMenu('Fork') },
];

test.describe('every form dialog has the same shape', () => {
  for (const { width, tag } of [
    { width: 375, tag: '' },
    { width: 1280, tag: ' @desktop' },
  ])
    for (const { title, path, fields, help, closeButtons = 0, open } of SHAPED)
      test(`[web-123] [web-702] ${title} has a head, a foot, and room around its fields at ${width}${tag}`, async ({
        page,
      }) => {
        await start(page, path, width);
        await open(page);
        const dialog = page.getByRole('dialog', { name: title, exact: true });
        await expect(dialog).toBeVisible();
        const shape = await shapeOf(dialog);
        expect(shape).toMatchObject({ headLine: '1px', footLine: '1px', closeButtons });
        expect(shape.labelGaps).toHaveLength(fields);
        expect(Math.min(...shape.labelGaps)).toBeGreaterThanOrEqual(5);
        expect(shape.helpGaps).toHaveLength(help);
        for (const gap of shape.helpGaps) expect(gap).toBeGreaterThanOrEqual(5);
      });
});
