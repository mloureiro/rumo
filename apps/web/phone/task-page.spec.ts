import {
  MODEL_ALIASES,
  configureClientTaskRoute,
  dismissQuestionClientTaskRoute,
  replyClientTaskRoute,
  setNotBeforeClientTaskRoute,
  stopClientTaskRoute,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { OWNER_KEYS } from '../test/board-world.js';
import { DIRECTORY_REPO } from '../test/task-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const paragraphs = (count: number): string =>
  Array.from(
    { length: count },
    (_, index) =>
      `Paragraph ${index + 1}: the agent weighed the options for the badge against the existing palette before asking.`,
  ).join('\n\n');

async function openPlain(
  page: Page,
  options: { readonly prompt: string; readonly icon?: string },
): Promise<void> {
  const world = new PhoneWorld();
  await world.seed({
    id: 'task-plain',
    title: 'Plain task',
    status: 'todo',
    prompt: options.prompt,
    ...(options.icon === undefined ? {} : { icon: options.icon }),
  });
  await world.seedNotes('task-plain', [{ id: 'n1', author: 'agent', body: 'A note after it' }]);
  await serve(page.context(), world);
  await page.goto('/tasks/task-plain');
  await unlock(page);
  await expect(page.getByRole('heading', { name: 'Plain task' })).toBeVisible();
}

async function dependencyWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
  world.onlineWithinSeconds = 270;
  world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' }];
  const blockers = Array.from({ length: 20 }, (_, index) => `blocker-${index + 1}`);
  for (const id of blockers) {
    await world.seed({
      id,
      title: `${id}: review the pull request that moves every task title`,
      status: 'todo',
    });
  }
  await world.seed({ id: 'one', title: 'Waits for one', status: 'todo' });
  world.dependencies.set('one', blockers.slice(0, 1));
  await world.seed({ id: 'four', title: 'Waits for four', status: 'todo' });
  world.dependencies.set('four', blockers.slice(0, 4));
  await world.seed({ id: 'three', title: 'Waits for three', status: 'todo' });
  world.dependencies.set('three', blockers.slice(0, 3));
  world.parentOf.set('three', 'blocker-5');
  const legacy = await world.seed({ id: 'legacy', title: 'Runs on a legacy path', status: 'todo' });
  legacy.legacyDirectory = await seal(
    await OWNER_KEYS,
    bindings.workdir({ task: 'legacy' }),
    '/old/place/that/is/long/enough/to/take/two/lines/in/a/narrow/column',
  );
  await world.seed({ id: 'full', title: 'Waits for twenty', status: 'needs-me' });
  await world.seedNotes('full', [{ id: 'n1', author: 'agent', body: paragraphs(12) }]);
  world.dependencies.set('full', blockers);
  return world;
}

async function openDetails(page: Page, path: string): Promise<void> {
  await serve(page.context(), await dependencyWorld());
  await page.goto(`${path}?tab=details`);
  await unlock(page);
}

const centre = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox();
  return (box?.y ?? 0) + (box?.height ?? 0) / 2;
};

test.describe('the task page top and prompt', () => {
  test('[web-045] a one-line prompt followed by a note shows no Show full prompt', async ({
    page,
  }) => {
    await openPlain(page, { prompt: 'Do the thing' });
    await expect(page.getByRole('article', { name: 'Prompt' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show full prompt' })).toHaveCount(0);
  });

  test('[web-045] a twelve-paragraph prompt shows Show full prompt', async ({ page }) => {
    await openPlain(page, { prompt: paragraphs(12) });
    await expect(page.getByRole('button', { name: 'Show full prompt' })).toBeVisible();
  });

  for (const viewport of ['', ' @desktop']) {
    test(`[web-045] a task opened on another tab shows the newest entry in the conversation${viewport}`, async ({
      page,
    }) => {
      const world = new PhoneWorld();
      await world.seed({ id: 'long', title: 'Long task', status: 'running' });
      await world.seedNotes('long', [
        { id: 'n1', author: 'agent', body: paragraphs(30) },
        { id: 'n2', author: 'agent', body: 'The newest note' },
      ]);
      await serve(page.context(), world);
      await page.goto(`/tasks/long?tab=${viewport === '' ? 'details' : 'runs'}`);
      await unlock(page);

      await page.getByRole('link', { name: /^Conversation/ }).click();

      await expect(page.getByText('The newest note')).toBeInViewport();
    });
  }

  test('[web-037] sizes the items of the Task menu at the touch target', async ({ page }) => {
    await openPlain(page, { prompt: 'Do the thing' });
    await page.getByRole('button', { name: 'Task actions menu' }).click();
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeVisible();
    for (const item of await items.all()) {
      expect((await item.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test('[web-037] shows the Add a task icon button at rest, beside the back arrow of a tablet @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await openPlain(page, { prompt: 'Do the thing' });
    const add = page.getByRole('button', { name: 'Add a task icon' });
    await page.mouse.move(0, 0);
    await expect(add).toHaveCSS('opacity', '1');
    const back = await page.getByRole('link', { name: 'Back to Board' }).boundingBox();
    const slot = await add.boundingBox();
    expect((slot?.x ?? 99) - ((back?.x ?? 0) + (back?.width ?? 0))).toBeLessThanOrEqual(8);
  });

  test('[web-156] the Waits for link takes the size of a label and the parent link too', async ({
    page,
  }) => {
    await serve(page.context(), await dependencyWorld());
    await page.goto('/tasks/three');
    await unlock(page);
    await expect(page.locator('.rumo-task-waits-entry a').first()).toHaveCSS('font-size', '12.5px');
    await page.goto('/tasks/three?tab=details');
    const parent = page.locator('.rumo-details-item a[href="/tasks/blocker-5"]');
    await expect(parent).toBeVisible();
    await expect(parent).toHaveCSS('font-size', '12.5px');
  });
});

test.describe('Copy under a message', () => {
  const NOTE = 'Copy agent note as markdown';
  const REPLY = 'Copy reply as markdown';

  async function expectTargetBand(page: Page, button: Locator): Promise<void> {
    await expect(button).toBeVisible();
    await expect(button).toHaveCSS('opacity', '1');
    const box = await button.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    const centre = (box?.y ?? 0) + (box?.height ?? 0) / 2;
    for (const y of [centre - 21, centre + 21]) {
      const hit = await page.evaluate(
        ([x, top]) =>
          document.elementFromPoint(x as number, top as number)?.closest('button')?.className,
        [(box?.x ?? 0) + (box?.width ?? 0) / 2, y],
      );
      expect(hit).toBe('rumo-task-copy');
    }
  }

  async function lastLineReachesCopy(page: Page, text: Locator, button: Locator): Promise<boolean> {
    const box = await button.boundingBox();
    const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    const bottom = await text.evaluate((element, column) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const rects: DOMRect[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        rects.push(...[...range.getClientRects()].filter((rect) => rect.width > 0));
      }
      const bottom = Math.max(...rects.map((rect) => rect.bottom));
      const onLastLine = rects.filter(
        (rect) => rect.bottom > bottom - 2 && rect.left <= column && column <= rect.right,
      );
      return onLastLine.length > 0 ? bottom : null;
    }, x);
    expect(bottom).not.toBeNull();
    return page.evaluate(
      ([column, edge]) =>
        document
          .elementFromPoint(column as number, (edge as number) - 1)
          ?.closest('.rumo-task-copy') !== null,
      [x, bottom],
    );
  }

  async function openRuns(page: Page): Promise<Locator> {
    const world = new PhoneWorld();
    await world.seed({ id: 'task-runs', title: 'Runs task', status: 'todo', prompt: 'Do it' });
    await world.seedRun('task-runs', 'run-first-0001', [
      {
        seq: 0,
        kind: 'text',
        data: {
          type: 'text',
          text: 'The [link](https://x.test) opens the last line of this reply, which ends on plain words.',
        },
      },
    ]);
    await serve(page.context(), world);
    await page.goto('/tasks/task-runs?tab=runs');
    await unlock(page);
    const drawer = page.getByRole('region', { name: 'Runs' });
    if (!(await drawer.isVisible())) {
      await page.getByRole('button', { name: 'Task actions menu' }).first().click();
      await page.getByRole('menuitem', { name: 'Transcript' }).click();
    }
    await expect(drawer.getByRole('button', { name: REPLY })).toBeAttached();
    return drawer;
  }

  test('[web-654] shows on a phone with no hover, and a press anywhere in 44 px reaches it', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openPlain(page, { prompt: 'Do the thing' });

    await expectTargetBand(page, page.getByRole('button', { name: NOTE }));
    await expectTargetBand(page, page.getByRole('button', { name: 'Copy prompt as markdown' }));
  });

  test('[web-654] a press on the last line of the prompt does not reach Copy on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openPlain(page, { prompt: 'Do the thing' });

    const reached = await lastLineReachesCopy(
      page,
      page.getByRole('article', { name: 'Prompt' }).locator('.rumo-task-prompt-body'),
      page.getByRole('button', { name: 'Copy prompt as markdown' }),
    );
    expect(reached).toBe(false);
  });

  test('[web-654] a press on the last line of a reply in Runs does not reach Copy on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const drawer = await openRuns(page);
    const button = drawer.getByRole('button', { name: REPLY });
    await expectTargetBand(page, button);

    const reached = await lastLineReachesCopy(page, drawer.locator('.markdown').last(), button);
    expect(reached).toBe(false);
  });

  test('[web-654] shows with no hover and keeps its 44 px target in the compact layout with a mouse @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await openPlain(page, { prompt: 'Do the thing' });
    await page.mouse.move(0, 0);

    await expectTargetBand(page, page.getByRole('button', { name: NOTE }));
    await expectTargetBand(page, page.getByRole('button', { name: 'Copy prompt as markdown' }));
  });

  test('[web-654] shows on hover and on keyboard focus of the message and moves nothing @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openPlain(page, { prompt: 'Do the thing' });
    const button = page.getByRole('button', { name: NOTE });
    const message = page.getByRole('article', { name: 'Agent note' });
    await page.mouse.move(0, 0);

    await expect(button).toHaveCSS('opacity', '0');
    const resting = await message.boundingBox();
    await expect(page.getByRole('button', { name: 'Copy prompt as markdown' })).toHaveCSS(
      'opacity',
      '1',
    );

    await message.hover();
    await expect(button).toHaveCSS('opacity', '1');
    expect(await message.boundingBox()).toEqual(resting);

    await page.mouse.move(0, 0);
    await expect(button).toHaveCSS('opacity', '0');
    await button.focus();
    await expect(button).toHaveCSS('opacity', '1');
    expect(await message.boundingBox()).toEqual(resting);
  });

  for (const [width, refused] of [
    [1200, false],
    [1440, false],
    [1200, true],
  ] as const) {
    test(`[web-654] keeps no empty line for the hidden button and moves nothing at ${width} px, copy ${refused ? 'refused' : 'done'} @desktop`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.addInitScript((refuses) => {
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: () => (refuses ? Promise.reject(new Error()) : Promise.resolve()) },
        });
      }, refused);
      const world = new PhoneWorld();
      await world.seed({ id: 'said', title: 'Said', status: 'needs-me' });
      await world.seedNotes('said', [
        { id: 'n1', author: 'agent', body: paragraphs(3) },
        { id: 'n2', author: 'user', body: paragraphs(3) },
        { id: 'n3', author: 'agent', body: 'Short' },
      ]);
      await serve(page.context(), world);
      await page.goto('/tasks/said');
      await unlock(page);
      const messages = page.locator('.rumo-task-message');
      await expect(messages).toHaveCount(3);

      for (const message of await messages.all()) {
        const bubble = message.locator('.rumo-task-bubble');
        const button = message.getByRole('button', { name: /^Copy/ });
        const boxes = async () => [
          await message.boundingBox(),
          await bubble.boundingBox(),
          (await button.boundingBox())?.x,
        ];
        await button.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        const [whole, body, action] = [
          await message.boundingBox(),
          await bubble.boundingBox(),
          await button.boundingBox(),
        ];
        expect(Math.abs(whole!.y + whole!.height - (body!.y + body!.height))).toBeLessThanOrEqual(
          1,
        );
        expect(action!.x >= body!.x + body!.width || action!.x + action!.width <= body!.x).toBe(
          true,
        );

        const resting = await boxes();
        await button.click();
        await expect(
          refused ? message.getByRole('alert') : message.locator('[data-state="copied"]'),
        ).toBeVisible();
        expect(await boxes()).toEqual(resting);
      }
    });
  }

  test('[web-654] shows on hover and on keyboard focus of a reply in Runs @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const drawer = await openRuns(page);
    const button = drawer.getByRole('button', { name: REPLY });
    const item = drawer.locator('.rumo-transcript-event[data-kind="text"]');
    await page.mouse.move(0, 0);

    await expect(button).toHaveCSS('opacity', '0');
    const resting = await item.boundingBox();

    await item.hover();
    await expect(button).toHaveCSS('opacity', '1');
    expect(await item.boundingBox()).toEqual(resting);

    await page.mouse.move(0, 0);
    await expect(button).toHaveCSS('opacity', '0');
    await button.focus();
    await expect(button).toHaveCSS('opacity', '1');
    expect(await item.boundingBox()).toEqual(resting);
  });
});

test.describe('renaming on a phone', () => {
  test.use({ viewport: { width: 375, height: 700 } });

  async function openFailed(page: Page): Promise<PhoneWorld> {
    const world = new PhoneWorld();
    await world.seed({ id: 'failed', title: 'Ship the status badge', status: 'needs-me' });
    await world.seedNotes('failed', [
      { id: 'n1', author: 'agent', body: paragraphs(12) },
      { id: 'n2', author: 'system', kind: 'event', body: 'The agent stopped with an error.' },
    ]);
    await serve(page.context(), world);
    await page.goto('/tasks/failed');
    await unlock(page);
    await expect(page.getByRole('alert')).toContainText('The agent stopped with an error.');
    return world;
  }

  test('[web-518] gives the title field the width of the icon, and Cancel brings it back', async ({
    page,
  }) => {
    await openFailed(page);
    await page.getByRole('button', { name: 'Ship the status badge' }).click();

    const field = await page.getByRole('textbox', { name: 'Title' }).boundingBox();
    expect(field?.width ?? 0).toBeGreaterThanOrEqual(190);
    await expect(page.getByRole('button', { name: 'Add a task icon' })).toBeHidden();

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('button', { name: 'Add a task icon' })).toBeVisible();
  });

  test('[web-518] keeps a refused rename clear of the error line on a scrolled page', async ({
    page,
  }) => {
    const world = await openFailed(page);
    world.failCommand = configureClientTaskRoute.path;
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.getByRole('button', { name: 'Ship the status badge' }).click();
    await page.getByRole('textbox', { name: 'Title' }).fill('New name');
    await page.getByRole('button', { name: 'Save title' }).click();

    const message = page.locator('.rumo-task-rename-error');
    await expect(message).toBeVisible();
    const own = await message.boundingBox();
    const line = await page.locator('.rumo-task-error').boundingBox();
    expect((own?.y ?? 0) + (own?.height ?? 0)).toBeLessThanOrEqual(line?.y ?? 0);
  });
});

test.describe('the Details rows below the desktop tier', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('[web-153] a label is level with the first line of its value, whatever hangs below it', async ({
    page,
  }) => {
    await openDetails(page, '/tasks/legacy');
    const runsOn = page.locator('.rumo-task-row-label', { hasText: /^Runs on$/ });
    const pill = page.getByRole('combobox', { name: /^Runs on/ });
    await expect(pill).toBeVisible();
    await expect(page.locator('.rumo-details-under.rumo-task-path')).toBeVisible();
    expect(Math.abs((await centre(runsOn)) - (await centre(pill)))).toBeLessThanOrEqual(1);

    const labels = page.locator('.rumo-task-row-label', { hasText: /^Labels$/ });
    const add = page.getByRole('button', { name: 'New label' });
    expect(Math.abs((await centre(labels)) - (await centre(add)))).toBeLessThanOrEqual(1);
  });
});

test.describe('a focused control and the pinned composer', () => {
  test.use({ viewport: { width: 375, height: 700 } });

  test('[web-155] a focused Add stays above the composer and the reply box moves nothing', async ({
    page,
  }) => {
    await openDetails(page, '/tasks/full');
    const add = page.getByRole('button', { name: 'Waits for…' });
    const panel = page.locator('[data-pinned-panel]');
    await expect(add).toBeAttached();
    const covered = (await panel.boundingBox())?.y ?? 0;
    const below = ((await add.boundingBox())?.y ?? 0) + 44 - (covered + 20);
    await page.evaluate((distance) => window.scrollBy(0, distance), below);
    const hidden = await add.boundingBox();
    expect(hidden?.y ?? 0).toBeLessThan(covered);
    expect((hidden?.y ?? 0) + (hidden?.height ?? 0)).toBeGreaterThan(covered);

    await add.focus();
    await expect(add).toBeFocused();
    await expect
      .poll(async () => {
        const box = await add.boundingBox();
        const top = (await panel.boundingBox())?.y ?? 0;
        return (box?.y ?? 0) + (box?.height ?? 0) <= top;
      })
      .toBe(true);

    const scrolled = await page.evaluate(() => window.scrollY);
    await page.getByRole('textbox', { name: 'Reply' }).focus();
    await expect(page.getByRole('textbox', { name: 'Reply' })).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  });
});

test.describe('the task page on a desktop', () => {
  async function openThread(page: Page, body: string): Promise<void> {
    await page.setViewportSize({ width: 1280, height: 800 });
    const world = new PhoneWorld();
    await world.seed({ id: 'thread', title: 'Ship the status badge', status: 'needs-me' });
    await world.seedNotes('thread', [{ id: 'n1', author: 'agent', body }]);
    await serve(page.context(), world);
    await page.goto('/tasks/thread');
    await unlock(page);
    await expect(page.getByRole('region', { name: 'Task actions' })).toBeVisible();
  }

  const gapBelowComposer = async (page: Page): Promise<number> => {
    const box = await page.locator('[data-pinned-panel]').boundingBox();
    return 800 - ((box?.y ?? 0) + (box?.height ?? 0));
  };

  test('[web-522] scrolls the conversation alone under a top line that stays @desktop', async ({
    page,
  }) => {
    await openThread(page, paragraphs(40));
    const column = page.locator('[data-thread-scroll]');
    const title = page.getByRole('heading', { level: 1 });
    const before = await title.boundingBox();
    await expect.poll(() => column.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await column.evaluate((element) => element.scrollTo(0, 0));

    expect((await title.boundingBox())?.y).toBe(before?.y);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(800);
    expect(await gapBelowComposer(page)).toBeLessThanOrEqual(16);
  });

  test('[web-522] keeps the reply box at the bottom under a short thread @desktop', async ({
    page,
  }) => {
    await openThread(page, 'Done.');

    expect(await gapBelowComposer(page)).toBeLessThanOrEqual(16);
  });
});

const LONG_PATH = '/work/shared/workspace/projects/status-badge-svc';

async function openPinned(page: Page): Promise<void> {
  const world = new PhoneWorld();
  world.features = [...world.features, 'directories'];
  world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
  world.onlineWithinSeconds = 270;
  world.directories = [{ id: DIRECTORY_REPO, path: LONG_PATH, machine: 'laptop' }];
  await world.seed({
    id: 'pinned',
    title: 'Pinned task',
    status: 'todo',
    overrides: { machine: 'laptop', directoryId: DIRECTORY_REPO },
  });
  await serve(page.context(), world);
  await page.goto('/tasks/pinned?tab=details');
  await unlock(page);
  await expect(page.getByRole('combobox', { name: /^Runs on: laptop/ })).toBeVisible();
}

const overflowOf = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => element.scrollWidth - element.clientWidth);

test.describe('a long folder path in Details', () => {
  test('[web-523] stays inside Details and the page on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openPinned(page);

    expect(await overflowOf(page.locator('.rumo-details'))).toBeLessThanOrEqual(0);
    expect(await overflowOf(page.locator('html'))).toBeLessThanOrEqual(0);
  });

  test('[web-523] stays inside the Details column @desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openPinned(page);

    expect(await overflowOf(page.locator('aside.rumo-details'))).toBeLessThanOrEqual(0);
  });
});

test.describe('a short thread below the desktop tier', () => {
  for (const [width, height] of [
    [375, 812],
    [768, 1024],
  ] as const) {
    test(`[web-524] keeps the reply box at the bottom of a ${width} px screen`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openPlain(page, { prompt: 'Do the thing' });

      const box = await page.locator('[data-pinned-panel]').boundingBox();
      expect(height - ((box?.y ?? 0) + (box?.height ?? 0))).toBeLessThanOrEqual(16);
    });
  }
});

test.describe('a long error on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('[web-525] shows two lines of the sentence over its actions', async ({ page }) => {
    const world = new PhoneWorld();
    await world.seed({ id: 'failed', title: 'Ship the status badge', status: 'needs-me' });
    await world.seedNotes('failed', [
      {
        id: 'n1',
        author: 'system',
        kind: 'event',
        body: 'The agent stopped with an error because the test runner exited with code 1 after three attempts in the workspace root.',
      },
    ]);
    await serve(page.context(), world);
    await page.goto('/tasks/failed');
    await unlock(page);

    const sentence = page.locator('.rumo-task-error-sentence');
    await expect(sentence).toBeVisible();
    const lines = await sentence.evaluate(
      (element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight),
    );
    expect(Math.round(lines)).toBe(2);
    const line = await page.locator('.rumo-task-error').boundingBox();
    expect(Math.round(line?.height ?? 0)).toBeLessThanOrEqual(90);
  });
});

test.describe('the Model row in Details', () => {
  const CASES: readonly {
    readonly name: string;
    readonly model: string | null;
    readonly effort: 'medium' | null;
    readonly shown: string;
    readonly cut: boolean;
  }[] = [
    { name: 'both unset', model: null, effort: null, shown: 'Claude Code default', cut: false },
    ...MODEL_ALIASES.map(({ value, label }) => ({
      name: `the listed model ${label}`,
      model: value,
      effort: null,
      shown: label,
      cut: false,
    })),
    {
      name: 'a model name too long for the row',
      model: 'claude-opus-4-1-20250805-long-context',
      effort: 'medium',
      shown: 'claude-opus-4-1-20250805-long-context',
      cut: true,
    },
  ];

  // scrollWidth and clientWidth are whole pixels, and a cut under one pixel already draws the ellipsis.
  const cutOf = (locator: Locator): Promise<number> =>
    locator.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      return text.getBoundingClientRect().width - element.getBoundingClientRect().width;
    });

  const gapOf = (model: Locator, effort: Locator): Promise<number> =>
    Promise.all([model.boundingBox(), effort.boundingBox()]).then(
      ([first, second]) => (second?.x ?? 0) - ((first?.x ?? 0) + (first?.width ?? 0)),
    );

  async function check(page: Page, entry: (typeof CASES)[number]): Promise<void> {
    const world = new PhoneWorld();
    await world.seed({
      id: 'modelled',
      title: 'Modelled',
      status: 'todo',
      overrides: { model: entry.model, effort: entry.effort },
    });
    await serve(page.context(), world);
    await page.goto('/tasks/modelled?tab=details');
    await unlock(page);
    const model = page.getByRole('combobox', { name: /^Model:/ });
    const effort = page.getByRole('combobox', { name: /^Effort:/ });
    await expect(model).toBeVisible();

    expect(Math.abs((await centre(model)) - (await centre(effort)))).toBeLessThanOrEqual(1);
    expect(await overflowOf(effort.locator('.rumo-detail-pill-text'))).toBeLessThanOrEqual(0);
    const cut = await cutOf(model.locator('.rumo-detail-pill-text'));
    expect(cut > 0.01).toBe(entry.cut);
    expect(await gapOf(model, effort)).toBeLessThanOrEqual(3);
    await expect(page.locator('.rumo-details-model')).toHaveAttribute('title', entry.shown);
    expect(await overflowOf(page.locator('.rumo-details'))).toBeLessThanOrEqual(0);
  }

  for (const entry of CASES) {
    test(`[web-526] stays one row with ${entry.name} on a phone`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await check(page, entry);
    });

    test(`[web-526] stays one row with ${entry.name} on a 768 px screen`, async ({ page }) => {
      await page.setViewportSize({ width: 768, height: 1024 });
      // Every name here fits the row at this width, the long one included.
      await check(page, { ...entry, cut: false });
    });

    test(`[web-526] stays one row with ${entry.name} in the column @desktop`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await check(page, entry);
    });
  }
});

async function openLongThread(page: Page, error: string | null): Promise<void> {
  const world = new PhoneWorld();
  await world.seed({ id: 'long', title: 'Long thread', status: 'needs-me' });
  await world.seedNotes('long', [
    { id: 'n1', author: 'agent', body: paragraphs(30) },
    ...(error === null
      ? []
      : [{ id: 'n2', author: 'system' as const, kind: 'event' as const, body: error }]),
  ]);
  await serve(page.context(), world);
  await page.goto('/tasks/long');
  await unlock(page);
  await expect(page.getByRole('textbox', { name: 'Reply' })).toBeVisible();
}

const conversationRoom = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const column = document.querySelector('[data-thread-scroll]');
    if (column !== null) return column.clientHeight;
    const panel = document.querySelector('[data-pinned-panel]')?.getBoundingClientRect();
    const above = Math.max(
      ...['.rumo-task-top', '.rumo-task-error', '.rumo-task-tabs'].map(
        (selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0,
      ),
    );
    return Math.round((panel?.top ?? 0) - above);
  });

const FAILED = 'The agent stopped with an error.';

const at = (minutes: number): string => new Date(Date.now() + minutes * 60_000).toISOString();

const COLOUR = {
  header: 'Colour',
  question: 'Which colour should the badge use?',
  multiSelect: false,
  options: [{ label: 'Red' }, { label: 'Blue', recommended: true }],
};
const SCOPE = {
  header: 'Scope',
  question: 'How far should the change reach?',
  multiSelect: true,
  options: [{ label: 'Narrow' }, { label: 'Wide' }],
};

interface State {
  readonly name: string;
  readonly status: 'needs-me' | 'running' | 'waiting' | 'todo' | 'backlog';
  readonly overrides?: () => Record<string, unknown>;
  readonly questions?: readonly unknown[];
}

const QUIET: State = {
  name: 'Running with no activity',
  status: 'running',
  overrides: () => ({ lastActiveAt: at(-45) }),
};
const STOPPING: State = {
  name: 'Stopping',
  status: 'running',
  overrides: () => ({ stopRequested: true, lastActiveAt: at(-1) }),
};
const WAITING: State = {
  name: 'Waiting',
  status: 'waiting',
  overrides: () => ({ wakeAt: at(90) }),
};
const DELAYED: State = {
  name: 'delayed Todo',
  status: 'todo',
  overrides: () => ({ notBefore: at(600) }),
};
const BACKLOG: State = { name: 'Backlog', status: 'backlog' };

async function openState(page: Page, state: State, search = ''): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
  world.onlineWithinSeconds = 270;
  await world.seed({
    id: 'state',
    title: 'Ship the status badge',
    status: state.status,
    prompt: 'Make the status badge use the status palette.',
    overrides: {
      machine: 'laptop',
      ...(state.questions === undefined ? {} : { openQuestion: true }),
      ...state.overrides?.(),
    },
  });
  await world.seedNotes('state', [
    { id: 'n1', author: 'agent', body: paragraphs(30) },
    ...(state.questions === undefined
      ? []
      : [
          {
            id: 'q1',
            author: 'agent' as const,
            kind: 'question' as const,
            body: 'Questions',
            questions: state.questions,
          },
        ]),
  ]);
  await serve(page.context(), world);
  await page.goto(`/tasks/state${search}`);
  await unlock(page);
  await expect(page.getByRole('textbox', { name: 'Reply' })).toBeVisible();
  return world;
}

const composerButton = (page: Page, name: string | RegExp): Locator =>
  page.locator('[data-pinned-panel]').getByRole('button', { name });

async function clickTwice(page: Page, button: Locator, gap: number): Promise<void> {
  const box = await button.boundingBox();
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await page.mouse.click(x, y);
  await page.waitForTimeout(gap);
  await page.mouse.click(x, y);
}

test.describe('the room the text box leaves to the conversation', () => {
  test('[web-522] keeps 626 px at 1280x800 with the box on one line @desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openLongThread(page, null);

    expect(await conversationRoom(page)).toBeGreaterThanOrEqual(626);
    const box = await page.locator('[data-pinned-panel]').boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual(56);
  });

  test('[web-524] keeps the box on one line at 768x1024 @desktop', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await openLongThread(page, null);

    const box = await page.locator('[data-pinned-panel]').boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual(64);
  });

  test('[web-524] keeps the Running placeholder on one line at 768x1024 @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await openState(page, { ...STOPPING, overrides: () => ({ lastActiveAt: at(-1) }) });

    const box = await page.locator('[data-pinned-panel]').boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual(64);
  });

  test('[web-114] centres one line of text in the field on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await openState(page, BACKLOG);
    const reply = page.getByRole('textbox', { name: 'Reply' });
    await reply.fill('One line');

    const spare = await reply.evaluate((field) => {
      const style = getComputedStyle(field);
      const px = (value: string): number => Number.parseFloat(value);
      return (
        field.getBoundingClientRect().height -
        px(style.borderTopWidth) -
        px(style.borderBottomWidth) -
        px(style.paddingTop) -
        px(style.paddingBottom) -
        px(style.lineHeight)
      );
    });
    expect(Math.abs(spare)).toBeLessThanOrEqual(1);
  });

  for (const [name, error, room] of [
    ['no error', null, 601],
    ['an error line', FAILED, 530],
  ] as const) {
    test(`[web-524] keeps ${room} px at 375x812 with ${name}`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await openLongThread(page, error);

      expect(await conversationRoom(page)).toBeGreaterThanOrEqual(room);
    });
  }

  for (const [tag, width, height] of [
    ['', 375, 812],
    [' @desktop', 1280, 800],
  ] as const) {
    test(`[web-522] keeps the newest entry in view while the box grows${tag}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openLongThread(page, null);
      const last = page.getByText('Paragraph 30:', { exact: false });
      await expect(last).toBeInViewport({ ratio: 1 });

      await page
        .getByRole('textbox', { name: 'Reply' })
        .fill(Array.from({ length: 12 }, (_, line) => `line ${line}`).join('\n'));

      await expect
        .poll(async () => {
          const entry = await last.boundingBox();
          const box = await page.locator('[data-pinned-panel]').boundingBox();
          return (entry?.y ?? 0) + (entry?.height ?? 0) <= (box?.y ?? 0);
        })
        .toBe(true);
    });
  }

  for (const [tag, width, height, room] of [
    ['', 375, 812, 601],
    [' @desktop', 1280, 800, 618],
  ] as const) {
    for (const state of [QUIET, STOPPING, WAITING, DELAYED]) {
      test(`[web-522] keeps ${room} px at ${width}x${height} in ${state.name}${tag}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await openState(page, state);

        expect(await conversationRoom(page)).toBeGreaterThanOrEqual(room);
      });
    }

    test(`[web-522] leaves half of ${width}x${height} to the conversation under a question${tag}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openState(page, { name: 'question', status: 'needs-me', questions: [COLOUR, SCOPE] });
      await expect(page.getByRole('group', { name: 'Question' })).toBeVisible();

      expect(await conversationRoom(page)).toBeGreaterThanOrEqual(height / 2);
    });
  }

  for (const [tag, width, height] of [
    ['', 375, 812],
    [' @desktop', 1280, 800],
  ] as const) {
    for (const state of [DELAYED, BACKLOG]) {
      test(`[web-114] sends one comment for two clicks on the same spot in ${state.name}${tag}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        const world = await openState(page, state);
        const reply = page.getByRole('textbox', { name: 'Reply' });
        await reply.fill('A note');
        const comment = await composerButton(page, /^Comment/).boundingBox();
        const x = (comment?.x ?? 0) + (comment?.width ?? 0) / 2;
        const y = (comment?.y ?? 0) + (comment?.height ?? 0) / 2;

        await page.mouse.click(x, y);
        await expect(reply).toHaveValue('');
        await page.mouse.click(x, y);
        if (width < 768) await expect(composerButton(page, /^Comment/)).toHaveCount(0);
        else await expect(composerButton(page, /^Comment/)).toBeDisabled();
        await expect(composerButton(page, /^(Run now|Move to Todo)$/)).toBeEnabled();
        await expect(reply).toBeFocused();

        expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1);
        expect(world.commandsTo(setNotBeforeClientTaskRoute)).toEqual([]);
        expect(world.task('state').status).toBe(state.status);
      });
    }
  }

  test('[web-513] gives a cut error sentence its Details at 1280 px @desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const sentence = `The agent stopped with an error ${'in the workspace root '.repeat(14)}today.`;
    await openLongThread(page, sentence);

    await page.getByRole('button', { name: 'Details of the error' }).click();

    await expect(page.locator('.rumo-task-error-details')).toContainText('today.');
  });
});

test.describe('a second click where the row has changed', () => {
  const ASKING: State = { name: 'question', status: 'needs-me', questions: [COLOUR] };
  const LIVE: State = {
    name: 'Running',
    status: 'running',
    overrides: () => ({ lastActiveAt: at(-1) }),
  };

  for (const [tag, width, height] of [
    ['', 375, 812],
    [' @desktop', 1280, 800],
  ] as const) {
    for (const gap of [40, 350]) {
      for (const [name, state, route] of [
        ['Dismiss', ASKING, dismissQuestionClientTaskRoute],
        ['Stop', LIVE, stopClientTaskRoute],
      ] as const) {
        test(`[web-114] sends one command for two clicks on ${name} ${gap} ms apart${tag}`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height });
          const world = await openState(page, state);

          await clickTwice(page, composerButton(page, new RegExp(`^${name}$`)), gap);
          await expect(composerButton(page, /^Send & continue/)).toBeVisible();
          await page.waitForTimeout(500);

          expect(world.commandsTo(route)).toHaveLength(1);
          expect(world.task('state').status).toBe('needs-me');
        });
      }
    }

    test(`[web-114] takes a key press at once after the row changes, and a click after a moment${tag}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const world = await openState(page, ASKING);

      await composerButton(page, 'Dismiss').click();
      await expect(composerButton(page, 'Mark done')).toBeEnabled();
      await composerButton(page, 'Mark done').press('Enter');

      await expect.poll(() => world.task('state').status).toBe('done');
      await expect(composerButton(page, 'Mark done')).toHaveCount(0);
      await page.waitForTimeout(600);
      await page.getByRole('textbox', { name: 'Reply' }).fill('A note');
      await composerButton(page, /^Comment/).click();
      await expect.poll(() => world.commandsTo(replyClientTaskRoute).length).toBe(1);
    });
  }
});

test.describe('an answer chip pressed away from the conversation', () => {
  const question = (header: string) => ({
    header,
    question: `${header}?`,
    multiSelect: true,
    options: ['One', 'Two', 'Three', 'Four'].map((label) => ({
      label,
      description: 'An option with a description',
    })),
  });
  const FOUR: State = {
    name: 'four questions',
    status: 'needs-me',
    questions: ['Aa', 'Bb', 'Cc', 'Dd'].map(question),
  };

  for (const [tag, width, height, tabs] of [
    ['', 375, 812, ['conversation', 'runs', 'details']],
    [' @desktop', 1280, 800, ['runs']],
  ] as const) {
    for (const tab of tabs) {
      test(`[web-528] shows and focuses the card from the ${tab} tab${tag}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openState(page, FOUR, `?tab=${tab}`);

        if (tab === 'conversation') {
          await page.keyboard.press('End');
          await expect(page.getByRole('group', { name: 'Dd?' })).toBeInViewport();
        }

        await composerButton(page, /^Aa/).click();

        const card = page.getByRole('group', { name: 'Aa?' });
        await expect(card.getByRole('checkbox').first()).toBeFocused();
        await expect(card.getByRole('checkbox').first()).toBeInViewport({ ratio: 1 });
        await page.waitForTimeout(500);
        const shown = await card.evaluate((element) => {
          const above = Math.max(
            ...['.rumo-task-top', '.rumo-task-tabs'].map(
              (selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0,
            ),
          );
          const panel = document.querySelector('[data-pinned-panel]')?.getBoundingClientRect();
          const box = element.getBoundingClientRect();
          return Math.min(box.bottom, panel?.top ?? 0) - Math.max(box.top, above);
        });
        expect(shown).toBeGreaterThanOrEqual(150);
        const covered = await card.getByRole('heading', { name: 'Aa?' }).evaluate((title) => {
          const box = title.getBoundingClientRect();
          const above = Math.max(
            ...['.rumo-task-top', '.rumo-task-tabs'].map(
              (selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0,
            ),
          );
          const panel = document.querySelector('[data-pinned-panel]')?.getBoundingClientRect();
          return Math.max(above - box.top, box.bottom - (panel?.top ?? 0));
        });
        expect(covered).toBeLessThanOrEqual(0);
      });
    }
  }
});

test.describe('what stays in view on a long task', () => {
  const FOUR = ['Aa', 'Bb', 'Cc', 'Dd'].map((header) => ({ ...SCOPE, header }));

  for (const [width, height, tag] of [
    [375, 800, ''],
    [820, 1180, ' @desktop'],
    [1440, 700, ' @desktop'],
  ] as const) {
    test(`[web-661] a task that asks opens on the start of its question at ${width} px${tag}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openState(page, { name: 'asking', status: 'needs-me', questions: FOUR });
      const question = page.locator('.rumo-task-message[data-open]');

      const gap = async (): Promise<number> => {
        const top = (await question.boundingBox())?.y ?? 0;
        const above = await page.evaluate(() =>
          Math.max(
            ...['.rumo-header', '.rumo-task-bar', '.rumo-task-tabs'].map((selector) => {
              const box = document.querySelector(selector)?.getBoundingClientRect();
              return box === undefined ? 0 : box.bottom;
            }),
          ),
        );
        return top - above;
      };
      await expect.poll(gap).toBeGreaterThanOrEqual(0);
      expect(await gap()).toBeLessThanOrEqual(24);
    });

    test(`[web-662] the scope bar stays at the top while the task scrolls at ${width} px${tag}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openState(page, { name: 'long', status: 'needs-me' });

      const header = await page.locator('.rumo-header').boundingBox();
      const bar = await page.getByRole('heading', { level: 1 }).boundingBox();
      expect(header?.y).toBe(0);
      expect(bar?.y ?? 0).toBeGreaterThanOrEqual(header?.height ?? Infinity);
    });
  }

  test('[web-663] code in a message uses the mono typeface of the app', async ({ page }) => {
    const world = new PhoneWorld();
    await world.seed({ id: 'code', title: 'Code', status: 'needs-me' });
    await world.seedNotes('code', [{ id: 'n1', author: 'agent', body: 'Run `pnpm test` now.' }]);
    await serve(page.context(), world);
    await page.goto('/tasks/code');
    await unlock(page);

    const families = await page.getByText('pnpm test').evaluate((code) => {
      const mono = document.createElement('i');
      mono.style.fontFamily = 'var(--rumo-font-mono)';
      code.append(mono);
      return [getComputedStyle(code).fontFamily, getComputedStyle(mono).fontFamily];
    });
    expect(families[0]).toBe(families[1]);
  });
});
