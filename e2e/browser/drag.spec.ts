import { expect, test, type Locator, type Page } from '@playwright/test';
import { bindings } from '@rumo/sealing';

import { enrolledMachine } from '../src/fixtures/machines.js';
import { newTaskId } from '../src/fixtures/tasks.js';
import { useBoard } from '../src/harness/playwright.js';
import {
  UI_TIMEOUT_MS,
  backlogColumn,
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
    await expect(column(page, 'running').locator('.rumo-col-refusal')).toHaveText(
      'Only a worker moves a task here.',
    );
    await expect(page.locator('[data-column="proposals"] .rumo-col-refusal')).toHaveText(
      'Only an agent proposes a task.',
    );
    await expect(column(page, 'needs-me').locator('.rumo-col-refusal')).toHaveCount(0);
    await expect(page.locator('.rumo-drag-hint')).toContainText(`Moving${title}`);
    await page.mouse.up();

    await expect(page.locator('.rumo-col-refusal, .rumo-drag-hint')).toHaveCount(0);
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

const centreOf = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

const evidenceAt = async (page: Page, { x, y }: { readonly x: number; readonly y: number }) =>
  JSON.stringify(
    await page.evaluate(
      (pointer) => {
        const boxOf = (element: Element) => {
          const { top, bottom } = element.getBoundingClientRect();
          return `${element.getAttribute('data-drop') ?? element.className} ${top}..${bottom}`;
        };
        return {
          pointer,
          scrollY: window.scrollY,
          mainScrollTop: document.querySelector('main')?.scrollTop,
          height: window.innerHeight,
          lifted: document.querySelector('[data-lifted]') !== null,
          under: document.elementsFromPoint(pointer.x, pointer.y).slice(0, 6).map(boxOf),
          boxes: [...document.querySelectorAll('[data-drop], .rumo-phone-nav')].map(boxOf),
        };
      },
      { x, y },
    ),
  );

const boxUnder = (page: Page, { x, y }: { readonly x: number; readonly y: number }) =>
  page.evaluate(
    (pointer) =>
      document
        .elementsFromPoint(pointer.x, pointer.y)
        .filter((element) => element.closest('[data-lifted]') === null)
        .map((element) => element.closest('[data-drop]')?.getAttribute('data-drop'))
        .find((box) => box !== undefined),
    { x, y },
  );

type Recording = typeof globalThis & { shifted?: unknown[] };

const recordShifts = (page: Page) =>
  page.evaluate(() => {
    const shifted: unknown[] = [];
    (window as Recording).shifted = shifted;
    const { animate } = Element.prototype;
    Element.prototype.animate = function (keyframes, options) {
      if (this.matches('[data-card]:not([data-lifted])')) {
        shifted.push((options as KeyframeAnimationOptions).duration);
      }
      return animate.call(this, keyframes, options);
    };
  });

const recordedShifts = (page: Page) =>
  page.evaluate(() => [...new Set((window as Recording).shifted)]);

const shifting = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter(({ effect }) =>
        (effect as KeyframeEffect | null)?.target?.matches('[data-card]:not([data-lifted])'),
      )
      .map(({ effect }) => effect?.getTiming().duration),
  );

test.describe('what a drag shows', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['projects', 'cross-project-order'],
    auth: 'no-login',
  });

  const queued = async (page: Page, count: number, width?: number) => {
    if (width !== undefined) await page.setViewportSize({ width, height: 760 });
    const account = await seedAccount(harness.board);
    for (const task of (await account.user.ok('client.tasks.list', {})).tasks)
      await account.user.ok('client.tasks.set-closed', { id: task.id, closed: true });
    const titles = Array.from({ length: count }, (_, index) => uniqueTitle(`row ${index}`));
    for (const title of titles) await todo(account, title);
    await openBoard(page, account);
    await expect(cardIn(page, 'todo', titles.at(-1)!)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    return { account, titles };
  };

  test('[web-502] the space for the card is the only dashed accent box', async ({ page }) => {
    const { titles } = await queued(page, 3);

    const fill = () =>
      column(page, 'todo').evaluate((element) => getComputedStyle(element).backgroundColor);
    const resting = await fill();

    await holdOver(page, titles[2]!, await centreOf(cardIn(page, 'todo', titles[0]!)));
    await expect(page.locator('.rumo-drag-label')).toBeVisible();

    expect(await fill()).toBe(resting);

    const dashed = await page.evaluate(() => {
      const accent = getComputedStyle(document.querySelector('.rumo-drop-place')!).borderTopColor;
      return [...document.querySelectorAll('main *')]
        .filter((element) => {
          const style = getComputedStyle(element);
          return (
            (style.outlineStyle === 'dashed' && style.outlineColor === accent) ||
            (style.borderTopStyle === 'dashed' && style.borderTopColor === accent)
          );
        })
        .map((element) => element.className);
    });
    expect(dashed).toEqual(['rumo-drop-place']);
    await page.mouse.up();
  });

  for (const { motion, shifts } of [
    { motion: 'no-preference', shifts: [160] },
    { motion: 'reduce', shifts: [] },
  ] as const) {
    test(`[web-502] the other cards make room with motion set to ${motion}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion });
      const { titles } = await queued(page, 3);
      const top = (await cardIn(page, 'todo', titles[0]!).boundingBox())!;
      const first = { x: top.x + top.width / 2, y: top.y + top.height / 4 };
      await holdOver(page, titles[2]!, await centreOf(cardIn(page, 'todo', titles[2]!)));
      const label = page.locator('.rumo-drag-label');
      await expect(label).toContainText('3 of 3');
      const card = cardIn(page, 'todo', titles[0]!);
      const before = (await card.boundingBox())!.y;
      await recordShifts(page);

      await page.mouse.move(first.x, first.y);

      await expect(label).toContainText('1 of 3');
      await expect.poll(async () => (await card.boundingBox())!.y).toBeGreaterThan(before);
      expect(await recordedShifts(page)).toEqual(shifts);
      if (motion === 'reduce') expect(await shifting(page)).toEqual([]);
      await page.mouse.up();
    });
  }

  test('[web-502] a dropped card is never drawn back where it came from', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    const { titles } = await queued(page, 9);
    const moved = titles[8]!;
    await page.locator('main').evaluate((main) => main.scrollTo(0, main.scrollHeight));
    await holdOver(page, moved, await centreOf(cardIn(page, 'todo', titles[6]!)));
    const space = await page.locator('.rumo-drop-place').boundingBox();
    await page.evaluate((title) => {
      const frames: number[] = [];
      const started = performance.now();
      const look = (): void => {
        const card = [...document.querySelectorAll('.rumo-board article')].find(
          (one) => one.textContent?.includes(title) === true && !one.closest('[data-lifted]'),
        );
        const box = card?.getBoundingClientRect();
        if (box !== undefined && box.height > 0) frames.push(Math.round(box.top));
        if (performance.now() - started < 1000) requestAnimationFrame(look);
        else document.body.dataset['frames'] = JSON.stringify(frames);
      };
      requestAnimationFrame(look);
    }, moved);

    await page.mouse.up();

    await expect(page.locator('body')).toHaveAttribute('data-frames', /\d/);
    const frames = JSON.parse(
      (await page.locator('body').getAttribute('data-frames'))!,
    ) as number[];
    expect([...new Set(frames)]).toEqual([Math.round(space!.y)]);
  });

  test('[web-502] the label stays inside the window over the Closed bar', async ({ page }) => {
    const { titles } = await queued(page, 1);
    const box = await cardIn(page, 'todo', titles[0]!).boundingBox();
    const bar = await centreOf(page.getByRole('button', { name: 'Open Closed' }));
    await page.mouse.move(box!.x + 4, box!.y + 8);
    await page.mouse.down();
    await page.mouse.move(box!.x + 14, box!.y + 18, { steps: 4 });
    await page.mouse.move(bar.x, bar.y, { steps: 16 });
    const label = page.locator('.rumo-drag-label');
    await expect(label).toHaveText('Closed · Closes the task');

    await expect
      .poll(async () => {
        const shown = await label.boundingBox();
        return shown!.x + shown!.width;
      })
      .toBeLessThanOrEqual(page.viewportSize()!.width - 8);
    await page.keyboard.press('Escape');
  });

  test('[web-509] a row held outside its group says it only moves inside it', async ({ page }) => {
    const { titles } = await queued(page, 2);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'List' })
      .click();
    const list = page.locator('.rumo-list');
    const handle = list.getByRole('button', { name: `Move ${titles[0]!}` });
    await handle.waitFor();
    const running = list.getByRole('region', { name: /^Running/ });
    await running.evaluate((section) => section.scrollIntoView({ block: 'center' }));
    const from = await centreOf(handle);
    const outside = await centreOf(running);
    expect(await boxUnder(page, outside), await evidenceAt(page, outside)).toBe('running');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, from.y + 8, { steps: 4 });

    await page.mouse.move(outside.x, outside.y, { steps: 16 });

    await expect(page.locator('.rumo-drag-label'), await evidenceAt(page, outside)).toHaveText(
      'Here a row only changes place inside Todo.',
    );
    await page.mouse.up();
  });

  test('[web-509] a row dropped in the task that lifts it lands under the release', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    const { titles } = await queued(page, 9);
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'List' })
      .click();
    const list = page.locator('.rumo-list');
    const handle = list.getByRole('button', { name: `Move ${titles[8]!}` });
    const target = list.getByRole('listitem').filter({ hasText: titles[6]! });
    await target.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    const to = await centreOf(target);

    await handle.evaluate((grip, end) => {
      const box = grip.getBoundingClientRect();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const send = (type: string, clientY: number, buttons = 1): void => {
        const init = { bubbles: true, pointerId: 1, isPrimary: true, button: 0, buttons };
        grip.dispatchEvent(new PointerEvent(type, { ...init, clientX: x, clientY }));
      };
      send('pointerdown', y);
      send('pointermove', y - 10);
      send('pointermove', end);
      send('pointerup', end, 0);
    }, to.y - 8);

    await expect(page.getByText(`${titles[8]!} is 7 of 9 in Todo.`)).toBeVisible();
  });

  for (const width of [768, 375]) {
    test(`[web-573] a card held just above the bottom bar scrolls the board at ${width} px`, async ({
      page,
    }) => {
      const { account, titles } = await queued(page, 12, width);
      const bar = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
      const last = cardIn(page, 'todo', titles.at(-1)!);
      const first = await centreOf(cardIn(page, 'todo', titles[0]!));

      await holdOver(page, titles[0]!, { x: first.x, y: bar!.y - 6 });
      await page.waitForFunction(
        ({ title, limit }) =>
          [...document.querySelectorAll('[data-card]:not([data-lifted])')].some(
            (card) =>
              card.textContent!.includes(title) && card.getBoundingClientRect().bottom < limit,
          ),
        { title: titles.at(-1)!, limit: bar!.y - 48 },
        { polling: 'raf', timeout: UI_TIMEOUT_MS },
      );
      await page.mouse.move(first.x, bar!.y - 120);
      const over = await centreOf(last);
      await page.mouse.move(over.x, over.y);
      const label = page.locator('.rumo-drag-label');
      await expect(label, await evidenceAt(page, over)).toContainText('of 12');
      const shown = await label.textContent();
      await page.mouse.up();

      await expect
        .poll(async () => {
          const { tasks } = await account.user.ok('client.tasks.list', {});
          return tasks.filter((task) => task.status === 'todo').length;
        })
        .toBe(12);
      await expect(page.getByText(shown!.split(' · ')[0]!, { exact: false })).toBeVisible();
    });
  }

  for (const width of [768, 375]) {
    test(`[web-573] the space for a card held on the bottom bar stays in view at ${width} px`, async ({
      page,
    }) => {
      const { titles } = await queued(page, 36, width);
      const bar = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
      const scrolled = () =>
        page.evaluate(() => window.scrollY + document.querySelector('main')!.scrollTop);
      const first = await centreOf(cardIn(page, 'todo', titles[0]!));
      const before = await scrolled();

      await holdOver(page, titles[0]!, { x: first.x, y: bar.y + 20 });
      await expect.poll(scrolled, { timeout: UI_TIMEOUT_MS }).toBeGreaterThan(before + 800);

      const space = (await page.locator('.rumo-drop-place').boundingBox())!;
      expect(space.y).toBeGreaterThan(0);
      expect(space.y + space.height / 2).toBeLessThanOrEqual(bar.y);
      await page.keyboard.press('Escape');
      await page.mouse.up();
    });
  }

  for (const { width, from, shown } of [
    // From another column, so the space it takes makes the tallest one, and the board, a card taller.
    { width: 768, from: 'backlog', shown: 'of 13' },
    { width: 375, from: 'todo', shown: 'Closes the task' },
  ] as const) {
    test(`[web-573] a card held at the edge keeps its label where the board ends at ${width} px`, async ({
      page,
    }) => {
      const { account, titles } = await queued(page, 12, width);
      let lifted = cardIn(page, 'todo', titles[0]!);
      if (from === 'backlog') {
        const parked = uniqueTitle('parked');
        await createTitled(account, parked, { prompt: parked, status: 'backlog' });
        lifted = backlogColumn(page).getByRole('article').filter({ hasText: parked });
        await expect(lifted).toBeVisible({ timeout: UI_TIMEOUT_MS });
      }
      const bar = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
      const card = await centreOf(lifted);
      const column = await centreOf(cardIn(page, 'todo', titles[0]!));
      const held = { x: column.x, y: bar.y - 6 };

      await page.mouse.move(card.x, card.y);
      await page.mouse.down();
      await page.mouse.move(card.x + 8, card.y + 8, { steps: 4 });
      await expect(
        page.locator('[data-card][data-lifted]'),
        await evidenceAt(page, card),
      ).toBeVisible();
      await page.mouse.move(held.x, held.y, { steps: 16 });
      await page.waitForFunction(
        () => {
          const main = document.querySelector('main')!;
          const board = /auto|scroll/.test(getComputedStyle(main).overflowY)
            ? main
            : document.documentElement;
          return (
            board.scrollTop > 0 && board.scrollTop >= board.scrollHeight - board.clientHeight - 1
          );
        },
        undefined,
        { timeout: UI_TIMEOUT_MS },
      );

      const label = page.locator('.rumo-drag-label');
      await expect(label, await evidenceAt(page, held)).toContainText(shown);
      const read = await page.evaluate(async () => {
        const texts = new Set<string>();
        for (let frame = 0; frame < 60; frame += 1) {
          await new Promise(requestAnimationFrame);
          texts.add(document.querySelector('.rumo-drag-label')?.textContent ?? 'no label');
        }
        return [...texts];
      });
      expect(read, await evidenceAt(page, held)).toHaveLength(1);
      await page.keyboard.press('Escape');
      await page.mouse.up();
    });
  }

  test('[web-573] a card held on a pinned column name does not push the board away', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.clock.install();
    const { account, titles } = await queued(page, 9);
    const moved = titles[8]!;
    const main = page.locator('main');
    await main.evaluate((board) => board.scrollTo(0, board.scrollHeight));
    const scrolled = await main.evaluate((board) => board.scrollTop);

    const name = await centreOf(columnHead(page, 'done'));
    // The 350 ms the name is waited on pass by this clock alone, however slow the browser is.
    await page.clock.pauseAt(new Date(Date.now() + 10_000));
    await holdOver(page, moved, name);
    await expect(page.locator('.rumo-drag-label')).toHaveText(
      'Done · Newest first: it lands on top',
    );
    await page.clock.runFor(300);
    expect(await main.evaluate((board) => board.scrollTop)).toBe(scrolled);
    await page.mouse.up();
    await page.clock.resume();

    await expect
      .poll(async () => {
        const { tasks } = await account.user.ok('client.tasks.list', {});
        return tasks.filter((task) => task.status === 'done').length;
      })
      .toBeGreaterThan(0);
  });

  for (const [width, height, count] of [
    [1280, 500, 9],
    [768, 760, 18],
  ] as const) {
    test(`[web-573] a card brought onto the pinned Backlog name leaves the board still at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.clock.install();
      const { account, titles } = await queued(page, count);
      for (let index = 0; index < count; index += 1) {
        const title = uniqueTitle(`parked ${index}`);
        await createTitled(account, title, { prompt: title, status: 'backlog' });
      }
      await expect(backlogColumn(page).getByRole('article')).toHaveCount(count, {
        timeout: UI_TIMEOUT_MS,
      });
      const main = page.locator('main');
      await main.evaluate((board) => board.scrollTo(0, board.scrollHeight));
      await cardIn(page, 'todo', titles.at(-1)!).scrollIntoViewIfNeeded();
      const scrolled = await main.evaluate((board) => board.scrollTop);
      expect(scrolled).toBeGreaterThan(0);

      const name = await centreOf(backlogColumn(page).locator('.rumo-col-head'));
      await page.clock.pauseAt(new Date(Date.now() + 10_000));
      await holdOver(page, titles.at(-1)!, name);
      await expect(page.locator('.rumo-drag-label')).toBeVisible();
      await page.clock.runFor(300);

      expect(await main.evaluate((board) => board.scrollTop)).toBe(scrolled);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.clock.resume();
    });
  }

  test('[web-573] a card brought up a phone board leaves the page where it was', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 640 });
    await page.clock.install();
    const { account, titles } = await queued(page, 9);
    for (let index = 0; index < 9; index += 1) {
      const title = uniqueTitle(`parked ${index}`);
      await createTitled(account, title, { prompt: title, status: 'backlog' });
    }
    await expect(backlogColumn(page).getByRole('article')).toHaveCount(9, {
      timeout: UI_TIMEOUT_MS,
    });
    const card = cardIn(page, 'todo', titles[3]!);
    await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    const scrolled = await page.evaluate(() => window.scrollY);

    const from = await centreOf(card);
    await page.clock.pauseAt(new Date(Date.now() + 10_000));
    await holdOver(page, titles[3]!, { x: from.x, y: 140 });
    await expect(page.locator('[data-card][data-lifted]')).toBeVisible();

    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.clock.resume();
  });

  test('[web-573] a phone side margin names the section at that height', async ({ page }) => {
    const { titles } = await queued(page, 3, 375);
    await cardIn(page, 'todo', titles[2]!).evaluate((element) =>
      element.scrollIntoView({ block: 'center' }),
    );
    const second = await centreOf(cardIn(page, 'todo', titles[1]!));

    await holdOver(page, titles[2]!, { x: 8, y: second.y });

    await expect(page.locator('.rumo-drag-label')).toContainText('of 3');
    await page.mouse.up();
  });

  test('[web-572] a card moved from the menu and the card Undo puts back are both in view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    const { titles } = await queued(page, 14);
    const grip = page.getByRole('button', { name: `Move ${titles[0]!}`, exact: true });

    await grip.press('Enter');
    await page.getByRole('menuitem', { name: 'Move to bottom' }).press('Enter');

    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(grip).toBeFocused();
    await expect(grip).toBeInViewport({ ratio: 1 });

    await page.getByRole('button', { name: 'Undo' }).click();

    await expect(page.getByText(`${titles[0]!} is back in Todo.`)).toBeVisible();
    await expect(grip).toBeInViewport({ ratio: 1 });
  });

  for (const [width, height] of [
    [1280, 500],
    [375, 640],
  ] as const) {
    test(`[web-572] a card that Undo opens again is in view at its own place at ${width} px`, async ({
      page,
    }) => {
      const { titles } = await queued(page, 14, width);
      await page.setViewportSize({ width, height });
      const grip = page.getByRole('button', { name: `Move ${titles[0]!}`, exact: true });

      await grip.press('Enter');
      await page.getByRole('menuitem', { name: 'Closed', exact: true }).press('Enter');
      await page.getByRole('button', { name: 'Undo' }).click();

      await expect(page.getByText(`${titles[0]!} is back in Todo.`)).toBeVisible();
      await expect.poll(() => orderIn(page, 'todo', titles)).toEqual(titles);
      await expect(grip).toBeInViewport({ ratio: 1 });
    });
  }

  test('[web-504] Undo and Dismiss share a line in the toast on a phone', async ({ page }) => {
    const { titles } = await queued(page, 2, 375);
    await persistedMouseDrag(
      page,
      cardIn(page, 'todo', titles[1]!),
      cardIn(page, 'todo', titles[0]!),
      'top',
    );

    const undo = await centreOf(page.getByRole('button', { name: 'Undo' }));
    const dismiss = await centreOf(page.getByRole('button', { name: 'Dismiss' }));

    expect(Math.abs(undo.y - dismiss.y)).toBeLessThanOrEqual(1);
  });

  test('[web-571] a card moved by the keyboard stays where it was put, with the focus', async ({
    page,
  }) => {
    const { account, titles } = await queued(page, 3);
    const title = cardIn(page, 'todo', titles[0]!).getByRole('link', { name: titles[0]! });
    await title.focus();

    await page.keyboard.press(' ');
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.rumo-key-hint')).toContainText('Space drops');
    await expect(page.locator('.rumo-drop-place')).toContainText('2 of 3');
    await page.keyboard.press(' ');

    await expect(title).toBeFocused();
    await reopenBoard(page, account);
    await expect
      .poll(() => orderIn(page, 'todo', titles), { timeout: UI_TIMEOUT_MS })
      .toEqual([titles[1], titles[0], titles[2]]);
  });

  test('[web-571] Space does not scroll the page under a card, and Tab reaches its grip', async ({
    page,
  }) => {
    const { titles } = await queued(page, 12, 375);
    const card = cardIn(page, 'todo', titles[0]!);
    // A card the key hint would cover is scrolled clear of it, which is not what this is about.
    await card.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await card.getByRole('link', { name: titles[0]! }).focus();
    const before = await page.evaluate(() => window.scrollY);

    await page.keyboard.press(' ');
    await page.keyboard.press('Escape');

    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    await page.keyboard.press('Tab');
    await expect(card.getByRole('button', { name: `Move ${titles[0]!}` })).toBeFocused();
  });

  for (const width of [375, 768, 1280]) {
    test(`[web-572] the place shown by the keyboard is clear of the hint at ${width} px`, async ({
      page,
    }) => {
      const { titles } = await queued(page, 9, width);
      await page.setViewportSize({ width, height: 500 });
      await cardIn(page, 'todo', titles[0]!).getByRole('link', { name: titles[0]! }).focus();

      await page.keyboard.press(' ');
      for (let step = 0; step < 8; step += 1) await page.keyboard.press('ArrowDown');

      const place = page.locator('.rumo-drop-place');
      const hint = await page.locator('.rumo-key-hint').boundingBox();
      await expect
        .poll(async () => {
          const box = await place.boundingBox();
          return box!.y + box!.height;
        })
        .toBeLessThanOrEqual(hint!.y);

      for (let step = 0; step < 8; step += 1) await page.keyboard.press('ArrowUp');
      await expect(place).toHaveCount(0);
      const header = await page.locator('.rumo-header').boundingBox();
      const picked = page.locator('[data-card][data-picked="true"]');
      await expect
        .poll(async () => (await picked.boundingBox())!.y)
        .toBeGreaterThanOrEqual(header!.y + header!.height);
      await expect
        .poll(async () => {
          const box = await picked.boundingBox();
          return box!.y + box!.height;
        })
        .toBeLessThanOrEqual(hint!.y);
      await page.keyboard.press('Escape');
    });
  }

  test('[web-570] the grip is a touch target on a phone and opens the move menu', async ({
    page,
  }) => {
    const { titles } = await queued(page, 2, 375);
    const grip = page.getByRole('button', { name: `Move ${titles[0]!}` });
    const box = await grip.boundingBox();

    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await grip.click();
    await expect(page.getByRole('menuitem', { name: 'Move to bottom' })).toBeVisible();
  });
});
