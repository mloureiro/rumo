import { bindings, seal } from '@rumo/sealing';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { OWNER_KEYS } from '../test/board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

async function open(page: Page, queued = 30): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  await world.seed({ id: 'parked', title: 'Parked task', status: 'backlog' });
  for (let index = 0; index < queued; index += 1) {
    await world.seed({ id: `queued-${index}`, title: `Queued task ${index}`, status: 'todo' });
  }
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('link', { name: 'Parked task' })).toBeVisible();
  return world;
}

const headOf = (page: Page, column: string): Locator =>
  page.locator(`.rumo-col[data-column="${column}"] .rumo-col-head`);

const xOf = async (locator: Locator): Promise<number> => (await locator.boundingBox())?.x ?? -1;

const widthOf = async (locator: Locator): Promise<number> =>
  (await locator.boundingBox())?.width ?? -1;

const bodyOf = (page: Page, column: string): Locator =>
  page.locator(`.rumo-col[data-column="${column}"] .rumo-col-body`);

const bottomOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox();
  return box === null ? -1 : box.y + box.height;
};

const paintUnderLastCard = (page: Page, column: string): Promise<number> =>
  page.locator(`.rumo-col[data-column="${column}"]`).evaluate((section) => {
    const painted = [section, section.querySelector('.rumo-col-body')!].filter((element) => {
      const style = getComputedStyle(element);
      return style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none';
    });
    const cards = [...section.querySelectorAll('article')];
    return (
      Math.max(...painted.map((element) => element.getBoundingClientRect().bottom)) -
      cards.at(-1)!.getBoundingClientRect().bottom
    );
  });

const rightOf = async (locator: Locator): Promise<number> =>
  Math.round((await xOf(locator)) + (await widthOf(locator)));

test('[web-499] the board scrolls as one and the column names stay in view @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page);
  const head = headOf(page, 'todo');
  const before = (await head.boundingBox())?.y ?? -1;

  await page.getByRole('link', { name: 'Queued task 0', exact: true }).scrollIntoViewIfNeeded();
  await page.getByRole('link', { name: 'Queued task 29', exact: true }).scrollIntoViewIfNeeded();

  await expect(head).toBeInViewport({ ratio: 1 });
  expect((await head.boundingBox())?.y ?? -1).toBeLessThan(before);
  const scrolling = await page
    .locator('.rumo-col-body')
    .evaluateAll((bodies) => bodies.filter((body) => body.scrollHeight > body.clientHeight + 1));
  expect(scrolling).toHaveLength(0);
});

test('[web-499] on a phone the section name stays under the header while its cards scroll', async ({
  page,
}) => {
  await open(page);

  await page.getByRole('link', { name: 'Queued task 25', exact: true }).evaluate((link) => {
    link.scrollIntoView({ block: 'center' });
  });

  await expect(headOf(page, 'todo')).toBeInViewport({ ratio: 1 });
  const header = await page.locator('.rumo-header').boundingBox();
  const head = await headOf(page, 'todo').boundingBox();
  expect(Math.abs((head?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0)))).toBeLessThan(2);
});

for (const way of ['pointer', 'keyboard'] as const) {
  test(`[web-500] a half-hidden column widens over its neighbour for the ${way} and the neighbour keeps its box @desktop`, async ({
    page,
    browserName,
  }) => {
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width: 1280, height: 700 });
    await open(page);
    const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
    const neighbour = page.locator('.rumo-col[data-column="todo"]');
    const narrow = await widthOf(box);
    const neighbourX = await xOf(neighbour);
    const neighbourWidth = await widthOf(neighbour);

    if (way === 'pointer') await box.locator('article').hover();
    else {
      await page.getByRole('link', { name: 'Parked task' }).focus();
      await page.keyboard.press(`Shift+${tab}`);
      await page.keyboard.press(tab);
    }

    await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 100);
    expect(await xOf(neighbour)).toBe(neighbourX);
    expect(await widthOf(neighbour)).toBe(neighbourWidth);
  });
}

test('[web-500] a card dropped on the widened column does not land in the column under it @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const world = await open(page);
  const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
  const narrow = await widthOf(box);
  const queuedCards = page.locator('.rumo-col[data-column="todo"] article');
  await expect(queuedCards.first()).toBeVisible();
  const titles = await queuedCards.allTextContents();
  const card = await page.locator('article', { hasText: 'Queued task 1' }).first().boundingBox();
  const column = await box.boundingBox();
  if (card === null || column === null) throw new Error('the board is not laid out');

  await page.mouse.move(card.x + 40, card.y + 20);
  await page.mouse.down();
  await page.mouse.move(column.x + column.width / 2, column.y + 60, { steps: 10 });
  await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 130);
  const covering = { x: column.x + column.width + 60, y: column.y + 60 };
  await page.mouse.move(covering.x, covering.y, { steps: 5 });
  expect(column.x + (await widthOf(box))).toBeGreaterThan(covering.x);
  await expect(page.getByText('Only an agent proposes a task.').first()).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('[data-lifted]')).toHaveCount(0);

  // The column may stay wide under a pointer that rests on it, so it is left before the board is read.
  await page.mouse.move(1000, 600);
  await expect.poll(() => widthOf(box)).toBeLessThan(narrow + 1);
  expect(world.moves).toHaveLength(0);
  await expect(page.locator('.rumo-col[data-column="todo"] article')).toHaveText(titles);
});

async function openTwoProjects(page: Page, finished = 0): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  for (let index = 0; index < 10; index += 1) {
    await world.seed({
      id: `idea-${index}`,
      title: `Parked idea ${index}`,
      status: 'backlog',
      overrides: { projectId: PROJECT_ALPHA },
    });
  }
  await world.seed({ id: 'only', title: 'The only finished task', status: 'done' });
  for (let index = 0; index < finished; index += 1) {
    await world.seed({ id: `done-${index}`, title: `Finished ${index}`, status: 'done' });
  }
  for (let index = 0; index < 30; index += 1) {
    await world.seed({ id: `queued-${index}`, title: `Queued task ${index}`, status: 'todo' });
  }
  await world.seed({
    id: 'merged',
    title: 'Merged and waiting',
    status: 'needs-me',
    overrides: {
      prs: [
        {
          id: 'v',
          pr: await seal(await OWNER_KEYS, bindings.pr('v'), 'https://example.test/pr/1'),
          state: 'merged',
        },
      ],
    },
  });
  await serve(page.context(), world);
  await page.goto('/');
  await unlock(page);
  await expect(page.getByRole('link', { name: 'Parked idea 0', exact: true })).toBeAttached();
  return world;
}

const titleAt = (page: Page, x: number, y: number): Promise<string | null> =>
  page.evaluate(
    ([left, top]) =>
      document.elementFromPoint(left!, top!)?.closest('article')?.querySelector('a')?.textContent ??
      null,
    [x, y],
  );

test('[web-500] the card under the pointer stays under it when its column widens @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1400 });
  await openTwoProjects(page);
  const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
  const narrow = await widthOf(box);
  const low = await page.locator('article', { hasText: 'Parked idea 7' }).boundingBox();
  if (low === null) throw new Error('the card is not laid out');
  const x = low.x + 60;
  const y = low.y + low.height / 2;
  const before = await titleAt(page, x, y);

  await page.mouse.move(x, y);
  await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 130);

  expect(before).toBe('Parked idea 7');
  expect(await titleAt(page, x, y)).toBe(before);
});

test('[web-500] no frame of a widening column pushes the hovered card down at 768 px @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 760 });
  await open(page, 3);
  const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
  const card = box.locator('article');
  const narrow = await widthOf(box);
  const resting = await card.boundingBox();
  if (resting === null) throw new Error('the card is not laid out');
  await card.evaluate((element) => {
    const tops: number[] = [];
    (window as unknown as { tops: number[] }).tops = tops;
    const frame = () => {
      tops.push(element.getBoundingClientRect().top);
      requestAnimationFrame(frame);
    };
    frame();
  });

  await page.mouse.move(resting.x + resting.width / 2, resting.y + resting.height / 2);
  await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 100);

  const lowest = await page.evaluate(() =>
    Math.max(...(window as unknown as { tops: number[] }).tops),
  );
  expect(lowest).toBeLessThanOrEqual(resting.y);
});

test.describe('by touch on a tablet', () => {
  test.use({ hasTouch: true, viewport: { width: 768, height: 1400 } });

  test('[web-500] a second tap at the same place opens the card first tapped @desktop', async ({
    page,
  }) => {
    await openTwoProjects(page);
    const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
    const narrow = await widthOf(box);
    const card = await page.locator('article', { hasText: 'Parked idea 4' }).boundingBox();
    if (card === null) throw new Error('the card is not laid out');
    const x = card.x + 60;
    const y = card.y + 14;
    expect(await titleAt(page, x, y)).toBe('Parked idea 4');

    await page.touchscreen.tap(x, y);
    await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 130);
    await page.touchscreen.tap(x, y);

    await expect(page).toHaveURL(/\/tasks\/idea-4$/);
  });
});

for (const width of [768, 1280]) {
  test(`[web-108] a column opened from its bar is whole inside the window at ${width} px @desktop`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await openTwoProjects(page);
    const opensWhole = async (bar: string): Promise<void> => {
      await page.getByRole('button', { name: `Open ${bar}`, exact: true }).click();
      const focused = page.locator('.rumo-col-head:focus');
      await expect(focused).toBeVisible();
      const track = page.locator('.rumo-board-track', { has: focused });
      await expect
        .poll(async () => {
          const found = await track.boundingBox();
          return found === null ? null : found.x >= 0 && found.x + found.width <= width;
        }, bar)
        .toBe(true);
    };

    await opensWhole('Closed');
    for (const label of ['Backlog', 'Running', 'Needs me', 'Done']) {
      await page.getByRole('button', { name: `Collapse ${label}` }).dispatchEvent('click');
    }
    for (const bar of ['Proposals and Backlog', 'Running', 'Needs me', 'Done']) {
      await opensWhole(bar);
    }
  });
}

test('[web-499] a short column keeps its name while the board scrolls, and takes a drop down there @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const world = await openTwoProjects(page);
  const source = page.getByRole('link', { name: 'Queued task 29', exact: true });
  await source.scrollIntoViewIfNeeded();
  await page.locator('main').evaluate((main) => main.scrollBy(0, 200));

  await expect(headOf(page, 'done')).toBeInViewport({ ratio: 1 });
  await expect(headOf(page, 'backlog')).toBeInViewport({ ratio: 1 });
  await expect(headOf(page, 'needs-me')).toBeInViewport({ ratio: 1 });

  for (const column of ['done', 'backlog', 'needs-me']) {
    await expect(bodyOf(page, column)).not.toBeInViewport();
    expect(await paintUnderLastCard(page, column)).toBeLessThan(12);
  }

  const card = await page.locator('article', { hasText: 'Queued task 29' }).boundingBox();
  const head = await headOf(page, 'needs-me').boundingBox();
  if (card === null || head === null) throw new Error('the board is not laid out');
  await page.mouse.move(card.x + 40, card.y + 10);
  await page.mouse.down();
  await page.mouse.move(head.x + head.width / 2, card.y - 40, { steps: 10 });
  await page.mouse.up();

  await expect.poll(() => world.moves.map((move) => move.status)).toEqual(['needs-me']);
});

const edgesOf = (head: Locator): Promise<{ bottom: string; corner: string }> =>
  head.evaluate((element) => {
    const style = getComputedStyle(element);
    return { bottom: style.borderBottomWidth, corner: style.borderBottomLeftRadius };
  });

test('[web-499] a column name is a closed box only once its own box has passed @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await open(page);
  const main = page.locator('main');
  const short = headOf(page, 'backlog');
  const long = headOf(page, 'todo');
  await expect.poll(() => edgesOf(short)).toEqual({ bottom: '0px', corner: '0px' });

  await main.evaluate((element) => element.scrollBy(0, 600));

  await expect.poll(() => edgesOf(short)).toEqual({ bottom: '1px', corner: '10px' });
  expect(await edgesOf(long)).toEqual({ bottom: '0px', corner: '0px' });

  await main.evaluate((element) => element.scrollTo(0, 0));

  await expect.poll(() => edgesOf(short)).toEqual({ bottom: '0px', corner: '0px' });
});

test('[web-499] on a board of short columns each box ends at its last card and nothing scrolls @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, 1);

  expect(await paintUnderLastCard(page, 'todo')).toBeLessThan(12);
  expect(await paintUnderLastCard(page, 'backlog')).toBeLessThan(12);
  expect(await page.locator('main').evaluate((main) => main.scrollHeight - main.clientHeight)).toBe(
    0,
  );
});

test('[web-500] under the last card of a widened column the neighbour takes the click @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page);
  const box = page.locator('[data-width-key="backlog"] > .rumo-track-body');
  const narrow = await widthOf(box);
  await box.locator('article').hover();
  await expect.poll(() => widthOf(box)).toBeGreaterThan(narrow + 130);
  const x = (await xOf(box)) + narrow + 60;
  const under = (await bottomOf(bodyOf(page, 'backlog'))) + 20;
  const y = await page.locator('[data-column="todo"] article').evaluateAll((cards, floor) => {
    const boxes = cards.map((card) => card.getBoundingClientRect());
    const box = boxes.find((candidate) => candidate.top > floor)!;
    return box.top + box.height / 2;
  }, under);

  await page.mouse.click(x, y);

  await expect(page).toHaveURL(/\/tasks\/queued-\d+$/);
});

for (const width of [768, 1280]) {
  test(`[web-495] the set-up line stays in place and ends where the board ends at ${width} px @desktop`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await openTwoProjects(page);
    const line = page.getByRole('link', { name: 'Continue set-up' });
    const before = await xOf(line);

    await page.locator('main').evaluate((main) => main.scrollTo(main.scrollWidth, 0));

    expect(await xOf(line)).toBe(before);
    expect(await rightOf(page.locator('.rumo-board-above'))).toBe(
      await rightOf(page.locator('.rumo-board-tracks')),
    );
  });
}

for (const section of ['todo', 'done'] as const) {
  test(`[web-496] a jump to a long ${section} lands the section name just under the header`, async ({
    page,
  }) => {
    await openTwoProjects(page, 24);

    await page
      .getByRole('navigation', { name: 'Sections' })
      .getByRole('button', { name: section === 'todo' ? /^Todo/ : /^Done 25/ })
      .click();

    await expect
      .poll(async () => {
        const header = await page.locator('.rumo-header').boundingBox();
        const head = await headOf(page, section).boundingBox();
        return Math.abs((head?.y ?? 0) - ((header?.y ?? 0) + (header?.height ?? 0)));
      })
      .toBeLessThan(2);
  });
}

test('[web-495] Move merged to Done is a full touch target on a phone', async ({ page }) => {
  await openTwoProjects(page);

  const button = await page.getByRole('button', { name: /Move merged to Done/ }).boundingBox();

  expect(button?.height).toBeGreaterThanOrEqual(44);
});
