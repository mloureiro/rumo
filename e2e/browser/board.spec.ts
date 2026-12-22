import { MIN_CLIENT } from '@rumo/contract';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { enrolledMachine } from '../src/fixtures/machines.js';
import { useBoard } from '../src/harness/playwright.js';
import { settleFrames } from '../src/steps/polling.js';
import {
  CLIENT_PATHS,
  POLL_TIMEOUT_MS,
  BOARD_NAMES,
  UI_TIMEOUT_MS,
  backlogCard,
  backlogHandle,
  backlogOrder,
  card,
  cardIn,
  column,
  createTitled,
  mouseDrag,
  openBacklog,
  openBoard,
  orderIn,
  persistedMouseDrag,
  rail,
  reopenBacklog,
  reopenBoard,
  seedAccount,
  startWorker,
  statusOf,
  touchDrag,
  uniqueTitle,
  waitForStatus,
} from '../src/steps/board.js';

const REFRESH_FAILURE = /refresh|could(n.t| not)|unable|failed|not answering|retry/i;
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };

async function chooseWidth(page: Page, menu: string, choice: string): Promise<void> {
  await page.getByRole('button', { name: menu }).click();
  await page.getByRole('menuitemradio', { name: choice }).click();
}

async function boxOf(target: Locator): Promise<{ x: number; width: number }> {
  const box = await target.boundingBox();
  if (box === null) throw new Error('the element has no box');
  return box;
}

test.describe('board', () => {
  const harness = useBoard({ parts: ['api', 'web', 'cli'], features: [], auth: 'no-login' });

  test('[web-028] a task created through the contract appears without a reload', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    await openBoard(page, account);

    const title = uniqueTitle('live card');
    await createTitled(account, title, { prompt: title, status: 'todo' });

    await expect(cardIn(page, 'todo', title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
  });

  test('[web-028] with the event stream blocked a change still appears by polling', async ({
    page,
  }) => {
    test.setTimeout(POLL_TIMEOUT_MS + 60_000);
    const account = await seedAccount(harness.board);
    await page.route(`**${CLIENT_PATHS.events}*`, (route) => route.abort());
    await openBoard(page, account);

    const title = uniqueTitle('polled card');
    await createTitled(account, title, { prompt: title, status: 'todo' });

    await expect(cardIn(page, 'todo', title)).toBeVisible({ timeout: POLL_TIMEOUT_MS });
  });

  test('[web-028] a failed refresh keeps the stale cards and shows a warning', async ({ page }) => {
    const account = await seedAccount(harness.board);
    const stale = uniqueTitle('stale card');
    await createTitled(account, stale, { prompt: stale, status: 'todo' });
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', stale)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    const refreshWarning = page.getByRole('status').filter({ hasText: REFRESH_FAILURE });
    await expect(refreshWarning).toHaveCount(0);
    await page.route(`**${CLIENT_PATHS.list}*`, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'unavailable', message: 'down' } }),
      }),
    );
    const fresh = uniqueTitle('unseen card');
    await createTitled(account, fresh, { prompt: fresh, status: 'todo' });

    await expect(refreshWarning).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(cardIn(page, 'todo', stale)).toBeVisible();
    await expect(card(page, fresh)).toHaveCount(0);
  });

  test('[web-029] dragging moves a card from Todo to Needs me and the Todo order persists after a reload', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const moved = uniqueTitle('moves');
    const titles = [uniqueTitle('todo one'), uniqueTitle('todo two'), uniqueTitle('todo three')];
    const movedId = await createTitled(account, moved, { prompt: moved, status: 'todo' });
    for (const title of titles) {
      await createTitled(account, title, { prompt: title, status: 'todo' });
    }
    await page.setViewportSize({ width: 1280, height: 1200 });
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', moved)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await mouseDrag(page, cardIn(page, 'todo', moved), column(page, 'needs-me'));
    await expect(cardIn(page, 'needs-me', moved)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect.poll(() => statusOf(account, movedId)).toBe('needs-me');

    const before = await orderIn(page, 'todo', titles);
    expect(before).toHaveLength(3);
    const last = before[before.length - 1] as string;
    const head = before[0] as string;
    await persistedMouseDrag(page, cardIn(page, 'todo', last), cardIn(page, 'todo', head), 'top');
    await expect.poll(() => orderIn(page, 'todo', titles)).toEqual([last, ...before.slice(0, -1)]);
    const after = await orderIn(page, 'todo', titles);

    await reopenBoard(page, account);
    await expect.poll(() => orderIn(page, 'todo', titles)).toEqual(after);
  });

  test('[web-029] a Backlog row reorders by its handle and the order persists after a reload', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const titles = [
      uniqueTitle('backlog one'),
      uniqueTitle('backlog two'),
      uniqueTitle('backlog three'),
    ];
    for (const title of titles) {
      await createTitled(account, title, { prompt: title, status: 'backlog' });
    }
    await openBacklog(page, account);
    await expect(backlogCard(page, titles[2] as string)).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });

    const before = await backlogOrder(page, titles);
    expect(before).toHaveLength(3);
    const last = before[2] as string;
    const head = before[0] as string;
    await persistedMouseDrag(page, backlogHandle(page, last), backlogCard(page, head), 'top');
    await expect
      .poll(() => backlogOrder(page, titles))
      .toEqual([last, before[0] as string, before[1] as string]);
    const after = await backlogOrder(page, titles);

    await reopenBacklog(page, account);
    await expect.poll(() => backlogOrder(page, titles)).toEqual(after);
  });

  test('[web-029] dropping a card on Running is refused', async ({ page }) => {
    const account = await seedAccount(harness.board);
    const title = uniqueTitle('stays put');
    const id = await createTitled(account, title, { prompt: title, status: 'todo' });
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', title)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await mouseDrag(page, cardIn(page, 'todo', title), column(page, 'running'));
    await settleFrames(page);
    await expect(cardIn(page, 'todo', title)).toBeVisible();
    await expect(cardIn(page, 'running', title)).toHaveCount(0);
    expect(await statusOf(account, id)).toBe('todo');
  });

  test(
    '[web-029] a touch drag moves a card between columns on a phone @phone',
    {
      tag: '@phone-only',
    },
    async ({ page }) => {
      const account = await seedAccount(harness.board);
      const title = uniqueTitle('touch moves');
      const id = await createTitled(account, title, { prompt: title, status: 'todo' });
      await openBoard(page, account);
      await expect(cardIn(page, 'todo', title)).toBeVisible({ timeout: UI_TIMEOUT_MS });

      await touchDrag(page, cardIn(page, 'todo', title), column(page, 'needs-me'));

      await expect(cardIn(page, 'needs-me', title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
      await expect.poll(() => statusOf(account, id)).toBe('needs-me');
    },
  );

  test('[web-108] a column set to Hidden or Slice is kept after a reload and an open slice slides over its neighbours', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const todo = uniqueTitle('hidden todo');
    const waiting = uniqueTitle('needs me beside');
    await createTitled(account, todo, { prompt: todo, status: 'todo' });
    await createTitled(account, waiting, { prompt: waiting, status: 'needs-me' });
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await openBoard(page, account);
    await expect(cardIn(page, 'needs-me', waiting)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await chooseWidth(page, 'Todo column width', 'Hidden');
    await expect(rail(page, 'todo')).toBeVisible();
    await chooseWidth(page, 'Running and Waiting width', 'Slice, opens on hover');
    await expect(column(page, 'todo')).toHaveCount(0);

    await reopenBoard(page, account);
    await expect(rail(page, 'todo')).toBeVisible({ timeout: UI_TIMEOUT_MS });
    const closed = await boxOf(column(page, 'running'));
    const needsMe = await boxOf(column(page, 'needs-me'));
    expect(closed.width).toBeLessThan(needsMe.width / 2);

    await column(page, 'running').hover();
    const boardEdge = (await boxOf(rail(page, 'todo'))).x;
    await expect
      .poll(async () => (await boxOf(column(page, 'running'))).width)
      .toBeGreaterThan(closed.width * 2);
    await expect
      .poll(async () => (await boxOf(column(page, 'running'))).x)
      .toBeCloseTo(boardEdge, 0);
    const open = await boxOf(column(page, 'running'));
    expect(open.x + open.width).toBeGreaterThan(needsMe.x);
  });

  test('[web-032] a banner names a machine whose CLI is no longer accepted', async ({ page }) => {
    const account = await seedAccount(harness.board);
    const seeded = uniqueTitle('beside the banner');
    await createTitled(account, seeded, { prompt: seeded, status: 'todo' });
    const name = `old-cli-${Date.now().toString(36)}`;
    const machine = await enrolledMachine(harness.board, account.user, {
      key: account.key,
      name,
      init: false,
    });
    const refused = await machine.call(
      'machine.version',
      {},
      { contractHeader: MIN_CLIENT.cli - 1 },
    );
    expect(refused.status).toBe(412);

    await openBoard(page, account);

    const banner = page.getByRole('status').filter({ hasText: name });
    await expect(banner).toBeVisible({ timeout: UI_TIMEOUT_MS });
  });
});

test.describe('board with a running card', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['machine-grant'],
    auth: 'no-login',
  });

  test('[web-035] a running card shows context usage as a thin line', async ({ page }) => {
    test.setTimeout(POLL_TIMEOUT_MS + 60_000);
    const account = await seedAccount(harness.board);
    const worker = await startWorker(harness.board, account);
    try {
      const earlier = uniqueTitle('window teacher');
      const earlierId = await createTitled(account, earlier, { prompt: earlier, status: 'todo' });
      await waitForStatus(account, earlierId, 'needs-me');

      const title = uniqueTitle('context card');
      const id = await createTitled(account, title, {
        prompt: `${title}\n#stub: usage 80000\n#stub: sleep 30`,
        status: 'todo',
      });
      await waitForStatus(account, id, 'running');
      await openBoard(page, account);
      await expect
        .poll(
          async () =>
            (await account.user.ok('client.tasks.list', {})).tasks.find((task) => task.id === id)
              ?.context ?? null,
          { timeout: 30_000 },
        )
        .not.toBeNull();

      const line = cardIn(page, 'running', title).getByRole('progressbar', {
        name: BOARD_NAMES.context,
      });
      await expect(line).toBeVisible({ timeout: UI_TIMEOUT_MS });
      const box = await line.boundingBox();
      expect(box?.height ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(6);
      expect(Number(await line.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
    } finally {
      await worker.stop();
    }
  });
});
