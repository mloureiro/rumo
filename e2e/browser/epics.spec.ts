import { randomBytes, randomUUID } from 'node:crypto';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { bindings } from '@rumo/sealing';

import { useBoard } from '../src/harness/playwright.js';
import { chooseProject } from '../src/steps/project-menu.js';
import {
  UI_TIMEOUT_MS,
  boardLink,
  card,
  cardIn,
  openBoard,
  openTaskPage,
  seedAccount,
  uniqueTitle,
  type Account,
} from '../src/steps/board.js';
import { detailPill } from '../src/steps/task-page.js';

type Start = 'backlog' | 'todo' | 'needs-me';

const WHEN = { backlog: 'backlog', todo: 'now', 'needs-me': 'hold' } as const;

async function createProject(account: Account, name: string): Promise<string> {
  const id = randomUUID();
  await account.user.ok('client.projects.create', {
    id,
    name: await account.key.seal(bindings.projectName(id), name),
    icon: null,
  });
  return id;
}

async function addTask(
  account: Account,
  title: string,
  project: string,
  status: Start,
  parentId?: string,
): Promise<string> {
  const id = `t-${randomBytes(6).toString('hex')}`;
  await account.user.ok('client.tasks.create', {
    id,
    title: await account.key.seal(bindings.title({ task: id }), title),
    input: await account.key.seal(bindings.input({ origin: { task: id }, creator: 'user' }), title),
    when: WHEN[status],
    projectId: project,
    ...(parentId === undefined ? {} : { parentId }),
  });
  return id;
}

function strip(page: Page): Locator {
  return page.getByRole('region', { name: 'Epic summary' });
}

function count(page: Page, status: string): Locator {
  return strip(page).locator(`li[data-status="${status}"] .rumo-epic-number`);
}

function epicPill(page: Page, label: string): Locator {
  return page.getByRole('button', { name: `Epic: ${label}`, exact: true });
}

async function createInDialog(page: Page, name: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'New epic' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  await dialog.getByRole('button', { name: 'Create epic' }).click();
  await expect(dialog).toBeHidden({ timeout: UI_TIMEOUT_MS });
}

async function expectEmptyEpic(page: Page, name: string): Promise<void> {
  await expect(epicPill(page, name)).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(strip(page).getByRole('heading', { name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No open tasks in this epic' })).toBeVisible();
  await expect(strip(page).locator('li[data-status]')).toHaveCount(0);
}

test.describe('epics', () => {
  const harness = useBoard({
    parts: ['api', 'web'],
    features: ['projects', 'epics', 'epics-without-task'],
    auth: 'no-login',
  });

  test('[web-139] [web-140] [web-141] [web-410] [web-412] [api-129] [api-143] an epic is created from the header of a project that has none, and another from the page of a task with follow-ups, which filters the board to the tree with the strip counting its cards', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const projectName = uniqueTitle('epic project');
    const project = await createProject(account, projectName);
    const rootTitle = uniqueTitle('orchestrator');
    const childTitle = uniqueTitle('follow-up');
    const grandchildTitle = uniqueTitle('grand follow-up');
    const outsiderTitle = uniqueTitle('outsider');
    const headerEpic = uniqueTitle('header epic');
    const treeEpic = uniqueTitle('tree epic');
    const root = await addTask(account, rootTitle, project, 'todo');
    const child = await addTask(account, childTitle, project, 'backlog', root);
    await addTask(account, grandchildTitle, project, 'needs-me', child);
    await addTask(account, outsiderTitle, project, 'todo');

    await openBoard(page, account);
    await chooseProject(page, projectName);
    await expect(card(page, outsiderTitle)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await epicPill(page, 'All epics').click();
    await page.getByRole('menuitem', { name: 'New epic…' }).click();
    await createInDialog(page, headerEpic);
    await expectEmptyEpic(page, headerEpic);

    await openTaskPage(page, account, root);
    await expect(page.getByRole('heading', { name: rootTitle })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    await detailPill(page, 'Epic').click();
    await page.getByRole('option', { name: 'New epic…' }).click();
    await createInDialog(page, treeEpic);
    await expect(detailPill(page, 'Epic')).toContainText(treeEpic, { timeout: UI_TIMEOUT_MS });

    await boardLink(page).click();
    await expectEmptyEpic(page, headerEpic);
    await epicPill(page, headerEpic).click();
    await page.getByRole('menuitem', { name: new RegExp(treeEpic) }).click();

    await expect(strip(page).getByRole('heading', { name: treeEpic })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    await expect(cardIn(page, 'todo', rootTitle)).toBeVisible();
    await expect(cardIn(page, 'needs-me', grandchildTitle)).toBeVisible();
    await expect(card(page, outsiderTitle)).toHaveCount(0);
    await expect(page.getByRole('article')).toHaveCount(3);
    await expect(count(page, 'todo')).toHaveText('1');
    await expect(count(page, 'needs-me')).toHaveText('1');
    await expect(count(page, 'backlog')).toHaveText('1');
    await expect(strip(page).locator('li[data-status]')).toHaveCount(3);
  });
});
