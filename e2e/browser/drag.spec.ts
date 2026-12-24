import { expect, test, type Page } from '@playwright/test';
import { bindings } from '@rumo/sealing';

import { enrolledMachine } from '../src/fixtures/machines.js';
import { newTaskId } from '../src/fixtures/tasks.js';
import { useBoard } from '../src/harness/playwright.js';
import {
  UI_TIMEOUT_MS,
  cardIn,
  column,
  columnHead,
  createTitled,
  mouseDrag,
  openBoard,
  orderIn,
  persistedMouseDrag,
  rail,
  reopenBoard,
  seedAccount,
  statusOf,
  uniqueTitle,
  type Account,
} from '../src/steps/board.js';
import { createProject } from '../src/steps/worker.js';

const todo = async (account: Account, title: string, project?: string): Promise<string> =>
  createTitled(account, title, {
    prompt: title,
    status: 'todo',
    ...(project === undefined ? {} : { project }),
  });

const holdOver = async (page: Page, title: string, target: { x: number; y: number }) => {
  const box = await cardIn(page, 'todo', title).boundingBox();
  if (box === null) throw new Error('the card has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2 + 8, { steps: 4 });
  await page.mouse.move(target.x, target.y, { steps: 16 });
};

test.describe('dragging a card', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['projects', 'cross-project-order'],
    auth: 'no-login',
  });

  test('[web-502] the place the label names is where the card stays after a reload', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const [first, second, third] = [uniqueTitle('one'), uniqueTitle('two'), uniqueTitle('three')];
    for (const title of [first, second, third]) await todo(account, title);
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', third)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    const above = await cardIn(page, 'todo', second).boundingBox();
    await holdOver(page, third, { x: above!.x + above!.width / 2, y: above!.y + 4 });
    await expect(page.locator('.rumo-drag-label')).toHaveText('2 of 3 · stays Normal');
    await page.mouse.up();

    await expect
      .poll(() => orderIn(page, 'todo', [first, second, third]))
      .toEqual([first, third, second]);
    await reopenBoard(page, account);
    await expect
      .poll(() => orderIn(page, 'todo', [first, second, third]), { timeout: UI_TIMEOUT_MS })
      .toEqual([first, third, second]);
  });

  test('[web-502] a card ordered between the cards of another project stays there', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const home = await createProject(account.user, account.key, uniqueTitle('Home'));
    const work = await createProject(account.user, account.key, uniqueTitle('Work'));
    const [a, b, c] = [uniqueTitle('alpha'), uniqueTitle('bravo'), uniqueTitle('charlie')];
    await todo(account, a, work);
    await todo(account, b, work);
    await todo(account, c, home);
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', c)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await persistedMouseDrag(page, cardIn(page, 'todo', c), cardIn(page, 'todo', b), 'top');

    await reopenBoard(page, account);
    await expect
      .poll(() => orderIn(page, 'todo', [a, b, c]), { timeout: UI_TIMEOUT_MS })
      .toEqual([a, c, b]);
  });

  test('[web-506] a bar and the area below a column take the card', async ({ page }) => {
    const account = await seedAccount(harness.board);
    const title = uniqueTitle('to a bar');
    const id = await todo(account, title);
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await columnHead(page, 'done').hover();
    await column(page, 'done').getByRole('button', { name: 'Collapse Done' }).click();
    await expect(rail(page, 'done')).toBeVisible();

    const bar = await rail(page, 'done').boundingBox();
    await holdOver(page, title, { x: bar!.x + bar!.width / 2, y: bar!.y + bar!.height / 2 });
    await expect(column(page, 'done')).toBeVisible();
    await expect(page.locator('.rumo-drag-label')).toHaveText(
      'Done · Newest first: it lands on top',
    );
    await page.mouse.up();

    await expect.poll(() => statusOf(account, id)).toBe('done');

    const below = uniqueTitle('to the area below');
    const belowId = await todo(account, below);
    await expect(cardIn(page, 'todo', below)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await persistedMouseDrag(
      page,
      cardIn(page, 'todo', below),
      page.locator('[data-rest="needs-me"]'),
      'bottom',
    );

    await expect.poll(() => statusOf(account, belowId)).toBe('needs-me');
  });

  test('[web-503] Running says why it takes no card', async ({ page }) => {
    const account = await seedAccount(harness.board);
    const title = uniqueTitle('refused');
    const id = await todo(account, title);
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', title)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    const head = await columnHead(page, 'running').boundingBox();
    await holdOver(page, title, { x: head!.x + head!.width / 2, y: head!.y + head!.height / 2 });
    await expect(page.locator('.rumo-drag-label')).toHaveText('Only a worker moves a task here.');
    await page.mouse.up();

    await expect(cardIn(page, 'todo', title)).toBeVisible();
    expect(await statusOf(account, id)).toBe('todo');
  });

  test('[web-508] a proposal dropped on Todo stays a proposal when the prompt is cancelled', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const machine = await enrolledMachine(harness.board, account.user, {
      key: account.key,
      name: 'proposer',
      actsAsOwner: false,
    });
    const id = newTaskId();
    const title = uniqueTitle('proposed');
    await machine.ok('machine.add-task', {
      id,
      title: await account.key.seal(bindings.title({ task: id }), title),
      input: await account.key.seal(
        bindings.input({ origin: { task: id }, creator: 'agent' }),
        'a proposal',
      ),
      status: 'backlog',
      createdBy: 'agent',
    });
    await openBoard(page, account);
    const proposal = page.getByRole('article').filter({ hasText: title });
    await expect(proposal).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await mouseDrag(page, proposal, columnHead(page, 'todo'));

    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect((await account.user.ok('client.tasks.get', { id })).task).toMatchObject({
      status: 'backlog',
      proposed: true,
    });
  });
});
