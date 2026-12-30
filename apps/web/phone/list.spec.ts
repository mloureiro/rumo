import { answerClientTaskRoute, getClientTaskRoute, listClientTasksRoute } from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { tokens } from '../src/theme/tokens.js';
import { OWNER_KEYS } from '../test/board-world.js';
import { json } from '../test/fake-board.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const LONG_TITLE =
  'Renew the passport at the town hall and bring the old one, two photos and the receipt';
const LONG_TASK = 'task-long';

interface Type {
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly lineHeight: string;
}

async function headingType(page: Page): Promise<Type> {
  return page.getByRole('heading', { level: 1 }).evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
    };
  });
}

async function titleLevel(page: Page): Promise<Type> {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.fontSize = 'var(--rumo-text-title)';
    probe.style.lineHeight = 'var(--rumo-text-title-line)';
    probe.style.fontWeight = '650';
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const resolved = {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
    };
    probe.remove();
    return resolved;
  });
}

test.describe('page headings', () => {
  test('[web-128] page headings take the Title size', async ({ page }) => {
    const world = new PhoneWorld('none');
    await serve(page.context(), world);
    await page.goto('/');
    const handoff = page.getByRole('button', { name: /^sign in with your browser$/i });
    await expect(handoff).toBeVisible();
    const title = await titleLevel(page);
    await expect.poll(() => headingType(page)).toEqual(title);

    await handoff.click();
    world.approve();
    await expect(page.getByLabel(/passphrase/i)).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => headingType(page)).toEqual(title);

    await unlock(page);
    await expect(page.getByLabel(/passphrase/i)).toBeHidden();

    await page.goto('/no-such-page');
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect.poll(() => headingType(page)).toEqual(title);
  });
});

async function closedWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  const closed = { closed: true };
  await world.seed({
    id: 'task-plants',
    title: 'Water the plants',
    status: 'done',
    overrides: { ...closed, updatedAt: '2026-11-03T10:00:00.000Z' },
  });
  await world.seed({
    id: LONG_TASK,
    title: LONG_TITLE,
    status: 'done',
    overrides: { ...closed, projectId: PROJECT_ALPHA, updatedAt: '2026-11-02T10:00:00.000Z' },
  });
  await world.seed({
    id: 'task-invoice',
    title: 'File the invoice',
    status: 'backlog',
    overrides: { ...closed, updatedAt: '2026-11-01T10:00:00.000Z' },
  });
  return world;
}

async function openClosed(page: Page): Promise<void> {
  await serve(page.context(), await closedWorld());
  await page.goto('/list?status=closed');
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('list', { name: 'Closed' })).toBeVisible();
}

async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, token);
}

test.describe('the Closed group of List', () => {
  test('[web-068] caps the list at the list-page width, in line with its group @desktop', async ({
    page,
  }) => {
    await openClosed(page);
    const group = await page.getByRole('region', { name: /^Closed/ }).boundingBox();
    const list = await page.getByRole('list', { name: 'Closed' }).boundingBox();
    const root = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );

    expect(list?.width).toBeLessThanOrEqual(82.5 * root);
    expect(list?.x).toBeCloseTo(group?.x ?? Number.NaN, 0);
  });

  test('[web-068] draws the titles in the strong text colour @desktop', async ({ page }) => {
    await openClosed(page);
    const strong = await tokenColour(page, '--rumo-text-strong');
    const colourOf = (locator: Locator): Promise<string> =>
      locator.evaluate((element) => getComputedStyle(element).color);

    expect(await colourOf(page.getByRole('link', { name: 'File the invoice' }))).toBe(strong);
  });

  test('[web-068] puts the title on its own line above project, time and status', async ({
    page,
  }) => {
    await openClosed(page);
    const row = page.getByRole('listitem').filter({ hasText: LONG_TITLE });
    const link = row.getByRole('link', { name: LONG_TITLE });
    const title = await link.boundingBox();
    if (title === null) throw new Error('row not laid out');
    for (const detail of ['Alpha', 'Done']) {
      const box = await row.getByText(detail, { exact: true }).boundingBox();
      expect(box?.y).toBeGreaterThanOrEqual(title.y + title.height);
    }
    await expect(link).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('[web-068] opens the task on a tap on the row away from its title', async ({ page }) => {
    await openClosed(page);
    const row = page.getByRole('listitem').filter({ hasText: LONG_TITLE });

    const age = await row.getByText(/ ago$/).boundingBox();
    if (age === null) throw new Error('row not laid out');

    await page.touchscreen.tap(age.x + age.width / 2, age.y + age.height / 2);

    await expect(page.getByRole('heading', { name: LONG_TITLE })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(`/tasks/${LONG_TASK}`);
  });

  test('[web-068] opens the task from a click on the row away from its title, in the middle tier @desktop', async ({
    page,
  }) => {
    const { tablet, desktop } = tokens.breakpoint;
    const root = 16;
    await page.setViewportSize({ width: ((tablet + desktop) / 2) * root, height: 800 });
    await openClosed(page);
    const row = page.getByRole('listitem').filter({ hasText: LONG_TITLE });

    const age = await row.getByText(/ ago$/).boundingBox();
    if (age === null) throw new Error('row not laid out');

    await page.mouse.click(age.x + age.width / 2, age.y + age.height / 2);

    await expect(page.getByRole('heading', { name: LONG_TITLE })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(`/tasks/${LONG_TASK}`);
  });
});

const SILENT_SINCE = '2026-11-01T10:00:00.000Z';

test.describe('List on a phone', () => {
  test('[web-480] the signals above Needs me hold touch targets for their links and Take back', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seed({
      id: 'quiet',
      title: 'Quiet one',
      status: 'running',
      overrides: { lastActiveAt: SILENT_SINCE },
    });
    await world.seed({
      id: 'idea',
      title: 'An idea',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await serve(page.context(), world);
    await page.goto('/list?status=needs-me');
    await unlock(page);
    const signals = page.getByRole('list', { name: 'Signals' });
    await expect(signals.getByRole('button', { name: 'Take back' })).toBeVisible();

    const targets = signals.locator('a, button');
    await expect(targets).toHaveCount(3);
    for (const target of await targets.all()) {
      const box = await target.boundingBox();
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(tokens.size['touch-target']);
    }
  });
});

async function openListOn(page: Page, path: string, world: PhoneWorld): Promise<void> {
  await serve(page.context(), world);
  await page.goto(path);
  await unlock(page);
}

async function expectPageRing(page: Page, control: Locator): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', colorScheme);
    const ring = await control.evaluate((node) => ({
      style: getComputedStyle(node).outlineStyle,
      colour: getComputedStyle(node).outlineColor,
    }));
    expect(ring).toEqual({
      style: 'solid',
      colour: await tokenColour(page, '--rumo-surface-page'),
    });
  }
}

class UnsentPromptWorld extends PhoneWorld {
  taskLoads = 0;
  private release: () => void = () => undefined;
  private readonly held = new Promise<void>((resolve) => {
    this.release = resolve;
  });

  answerTaskLoad(): void {
    this.release();
  }

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (path === getClientTaskRoute.path) {
      this.taskLoads += 1;
      await this.held;
    }
    const answer = await super.answer(method, path, body);
    if (path !== listClientTasksRoute.path) return answer;
    const list = (await answer.json()) as { tasks: Record<string, unknown>[] };
    for (const task of list.tasks) delete task.input;
    return json(200, list);
  }
}

test.describe('the Start dialog of a proposal row', () => {
  test('[web-454] Start keeps focus while its prompt loads, ignores a second press and gets focus back on Escape', async ({
    page,
  }) => {
    const world = new UnsentPromptWorld();
    await world.seed({
      id: 'idea',
      title: 'An idea',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await openListOn(page, '/list?status=proposals', world);
    const startButton = page.getByRole('button', { name: 'Start' });

    await startButton.click();
    await expect(startButton).toHaveAttribute('aria-disabled', 'true');
    await expect(startButton).toBeFocused();
    await page.keyboard.press('Enter');
    world.answerTaskLoad();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    expect(world.taskLoads).toBe(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(startButton).toBeFocused();
  });
});

test.describe('the List rows and confirmation on a phone', () => {
  test('[web-489] Undo in the confirmation row draws its focus ring in the page colour, in light and dark', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seed({ id: 'parked', title: 'Parked', status: 'backlog' });
    await openListOn(page, '/list?status=backlog', world);
    const move = page.getByRole('button', { name: 'Move to Todo' });
    await expect(move).toBeVisible();
    await page.keyboard.press('Tab');
    await move.focus();
    await page.keyboard.press('Enter');
    const undo = page.getByRole('button', { name: 'Undo' });
    await expect(undo).toBeFocused();

    await expectPageRing(page, undo);
  });

  test('[web-489] the title link in the confirmation row draws its focus ring in the page colour, in light and dark', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seed({ id: 'shut', title: 'Shut', status: 'done', overrides: { closed: true } });
    await openListOn(page, '/list?status=closed', world);
    await page.getByRole('button', { name: 'Reopen' }).click();
    const link = page.getByRole('status').getByRole('link', { name: 'Shut' });
    await expect(link).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Closed' })).toBeFocused();
    await page.keyboard.press('Tab');
    await link.focus();

    await expectPageRing(page, link);
  });

  test('[web-481] the icon of the idle line sits beside its sentence', async ({ page }) => {
    await openListOn(page, '/list?status=needs-me', new PhoneWorld());
    const line = page.getByRole('list', { name: 'Running now' }).getByRole('listitem');
    const sentence = await line.locator('span').boundingBox();
    const icon = await line.locator('svg').boundingBox();
    if (sentence === null || icon === null) throw new Error('the idle line is not laid out');

    expect(icon.x + icon.width).toBeLessThanOrEqual(sentence.x);
    expect(icon.y + icon.height).toBeGreaterThan(sentence.y);
    expect(icon.y).toBeLessThan(sentence.y + sentence.height);
  });

  test('[web-474] the not seen dot of a long title sits on its first line', async ({ page }) => {
    const world = new PhoneWorld();
    await world.seed({
      id: 'idea',
      title: LONG_TITLE,
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    await openListOn(page, '/list?status=proposals', world);
    const link = page.getByRole('link', { name: LONG_TITLE });
    await expect(link).toBeVisible();

    const { lines, lineCentre, dotCentre } = await link.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()];
      const first = rects[0];
      const dot = node.parentElement?.querySelector('.rumo-list-dot')?.getBoundingClientRect();
      if (first === undefined || dot === undefined) throw new Error('no title or dot');
      return {
        lines: rects.length,
        lineCentre: first.top + first.height / 2,
        dotCentre: dot.top + dot.height / 2,
      };
    });

    expect(lines).toBeGreaterThan(1);
    expect(Math.abs(dotCentre - lineCentre)).toBeLessThanOrEqual(2);
  });

  test('[web-479] the grip keeps a touch target and takes no more of the row than on a desktop', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seed({ id: 'parked', title: 'Parked', status: 'backlog' });
    await openListOn(page, '/list?status=backlog', world);
    const row = page.getByRole('listitem', { name: 'Parked' });
    const grip = await row.getByRole('button', { name: 'Move Parked' }).boundingBox();
    const title = await row.getByRole('link', { name: 'Parked' }).boundingBox();
    const content = await row.locator('.rumo-list-top').boundingBox();
    if (grip === null || title === null || content === null) throw new Error('row not laid out');

    expect(Math.round(grip.width)).toBeGreaterThanOrEqual(tokens.size['touch-target']);
    expect(Math.round(grip.height)).toBeGreaterThanOrEqual(tokens.size['touch-target']);
    expect(grip.x + grip.width).toBeLessThanOrEqual(title.x + 0.5);
    expect(title.x - content.x).toBeLessThanOrEqual(32.5);
  });
});

async function inChipRow(chip: Locator): Promise<boolean> {
  return chip.evaluate((node) => {
    const row = node.parentElement?.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    if (row === undefined) throw new Error('no chip row');
    return box.left >= row.left - 0.5 && box.right <= row.right + 0.5;
  });
}

test.describe('the List chips on a phone', () => {
  test('[web-471] a new count on another chip leaves a scrolled, filtered list where it is', async ({
    page,
  }) => {
    const world = new PhoneWorld();
    for (let index = 0; index < 30; index += 1) {
      await world.seed({ id: `parked-${index}`, title: `Parked ${index}`, status: 'backlog' });
    }
    await openListOn(page, '/list?status=backlog', world);
    await expect(page.getByRole('link', { name: 'Parked 29' })).toBeAttached();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(0);

    await world.seed({ id: 'queued', title: 'Queued', status: 'todo' });
    const todo = page
      .getByRole('group', { name: 'Filters' })
      .getByRole('button', { name: /^Todo/ });
    await expect(todo).toHaveText('Todo1', { timeout: 15_000 });

    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  });

  test('[web-471] brings the chosen chip into view sideways, on load and when chosen', async ({
    page,
  }) => {
    await openListOn(page, '/list?status=closed', new PhoneWorld());
    const row = page.getByRole('group', { name: 'Filters' });
    const closed = row.getByRole('button', { name: /^Closed/ });
    await expect.poll(() => inChipRow(closed)).toBe(true);

    const all = row.getByRole('button', { name: 'All' });
    await all.dispatchEvent('click');
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await row.evaluate((node) => node.scrollTo({ left: 0 }));
    expect(await inChipRow(closed)).toBe(false);
    await closed.dispatchEvent('click');

    await expect.poll(() => inChipRow(closed)).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test('[web-571] the line of keys never covers the label of the place in a long List at 1280 @desktop', async ({
  page,
}) => {
  const world = new PhoneWorld();
  await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
  for (let index = 0; index < 14; index += 1) {
    await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
  }
  await page.setViewportSize({ width: 1280, height: 860 });
  await openListOn(page, '/list?status=todo', world);
  await page.getByRole('button', { name: 'Move Queued 0', exact: true }).focus();
  await page.keyboard.press(' ');
  const label = page.locator('.rumo-drag-label');
  const hint = page.locator('.rumo-key-hint');
  await expect(hint).toBeVisible();

  for (let step = 2; step <= 14; step += 1) {
    await page.keyboard.press('ArrowDown');
    await expect(label).toContainText(`${step} of 14`);
    const above = (await label.boundingBox())!;
    expect(above.y + above.height, `step ${step}`).toBeLessThanOrEqual(
      (await hint.boundingBox())!.y,
    );
  }
});

for (const [width, tag] of [
  [375, ''],
  [768, ' @desktop'],
] as const) {
  test(`[web-570] the grip menu of a row far down the List opens on the screen at ${width}${tag}`, async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
    for (let index = 0; index < 30; index += 1) {
      await world.seed({ id: `q${index}`, title: `Queued ${index}`, status: 'todo' });
    }
    await page.setViewportSize({ width, height: 760 });
    await openListOn(page, '/list?status=todo', world);
    const grip = page.getByRole('button', { name: 'Move Queued 20', exact: true });
    await grip.evaluate((button) => window.scrollBy(0, button.getBoundingClientRect().top - 263));

    await grip.click();

    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Move to top' })).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await menu.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  });
}

const QUESTION = [
  {
    header: 'Colour',
    question: 'Which colour?',
    options: [{ label: 'Red' }, { label: 'Blue' }],
  },
];

const BADGE_QUESTIONS = ['Colour', 'Size', 'Shape'].map((header) => ({
  header,
  question: `Which ${header.toLowerCase()} should the badge take, given the palette?`,
  options: [{ label: 'Red' }, { label: 'Blue' }],
}));
const LONG_MESSAGE = Array.from(
  { length: 14 },
  (_, line) => `Line ${line} of what the agent says about the palette and what each choice costs.`,
).join('\n\n');

async function askingWorld(questions = QUESTION): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seed({
    id: 'asks',
    title: 'Pick a colour',
    status: 'needs-me',
    overrides: { openQuestion: true },
  });
  await world.seedNotes('asks', [
    { id: 'm1', author: 'agent', body: LONG_MESSAGE },
    { id: 'q1', author: 'agent', kind: 'question', body: 'Asked', questions },
  ]);
  await world.seed({ id: 'below', title: 'The row below', status: 'needs-me' });
  // Enough rows that one of them lies wherever Submit was once the answered row has left.
  for (let index = 0; index < 12; index += 1) {
    await world.seed({ id: `more-${index}`, title: `More ${index}`, status: 'needs-me' });
  }
  return world;
}

async function openAnswer(page: Page, world: PhoneWorld): Promise<Locator> {
  await openListOn(page, '/list?status=needs-me', world);
  const row = page.getByRole('listitem', { name: 'Pick a colour' });
  await row.getByRole('button', { name: 'Answer', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Answer Pick a colour' });
  await expect(panel.getByRole('radio', { name: /Blue/ }).first()).toBeVisible();
  return panel;
}

interface Edges {
  readonly top: number;
  readonly bottom: number;
}

const edges = (target: Locator): Promise<Edges> =>
  target.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top: Math.round(top), bottom: Math.round(bottom) };
  });

// Where what is fixed at the bottom of the window begins: the navigation below 75em.
async function floorOf(page: Page): Promise<number> {
  const nav = page.locator('.rumo-phone-nav');
  if (await nav.isVisible()) return (await edges(nav)).top;
  return page.evaluate(() => window.innerHeight);
}

const barOf = (panel: Locator): Locator => panel.getByRole('region', { name: 'Task actions' });
const scrollY = (page: Page): Promise<number> => page.evaluate(() => Math.round(window.scrollY));
const scrollRowBelowIntoView = (page: Page): Promise<void> =>
  page
    .getByRole('listitem', { name: 'The row below' })
    .evaluate((element) => element.scrollIntoView({ block: 'end' }));

for (const [width, height, tag] of [
  [375, 812, ''],
  [768, 1024, ' @desktop'],
  [1280, 800, ' @desktop'],
] as const) {
  test(`[web-592] the panel of an open row stays inside its row at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const panel = await openAnswer(page, await askingWorld());

    const box = (await panel.boundingBox())!;
    const below = (await page.getByRole('listitem', { name: 'The row below' }).boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(below.y);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);

    if (width !== 375) return;
    const row = page.getByRole('listitem', { name: 'Pick a colour' });
    const targets = [
      row.getByRole('button', { name: 'Answer', exact: true }),
      panel.getByRole('button', { name: 'Submit answer' }),
      panel.getByRole('button', { name: 'Dismiss' }),
      panel.getByRole('button', { name: 'Show full message' }),
      panel.getByRole('link', { name: 'Open task' }),
    ];
    for (const target of targets) {
      const size = (await target.boundingBox())!;
      expect(Math.round(size.height)).toBeGreaterThanOrEqual(tokens.size['touch-target']);
    }
  });

  test(`[web-606] the answer bar stays at the bottom while the row passes, then ends the panel, at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const panel = await openAnswer(page, await askingWorld(BADGE_QUESTIONS));
    const bar = barOf(panel);

    expect((await edges(bar)).bottom).toBe(await floorOf(page));

    await scrollRowBelowIntoView(page);

    const rowEnd = (await edges(page.getByRole('listitem', { name: 'Pick a colour' }))).bottom;
    expect((await edges(bar)).bottom).toBeLessThan(await floorOf(page));
    expect(rowEnd - (await edges(bar)).bottom).toBeLessThanOrEqual(1);
    const last = panel.getByRole('radio', { name: /^Blue/ }).last();
    expect((await edges(last)).bottom).toBeLessThanOrEqual((await edges(bar)).top);
  });

  test(`[web-607] the first question of a long panel is clear of the answer bar on opening at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const panel = await openAnswer(page, await askingWorld(BADGE_QUESTIONS));
    const first = panel.getByRole('group', { name: /Which colour/ });
    const bar = barOf(panel);

    await expect
      .poll(async () => (await edges(first)).bottom - (await edges(bar)).top)
      .toBeLessThanOrEqual(0);
    expect((await edges(first)).top).toBeGreaterThanOrEqual(0);

    const before = await scrollY(page);
    await panel.getByRole('radio', { name: /^Blue/ }).first().check();
    await expect(bar.getByRole('button', { name: 'Colour: Blue' })).toBeVisible();
    expect(await scrollY(page)).toBe(before);
  });

  test(`[web-607] Tab and a number key bring their target clear of the answer bar at ${width}${tag}`, async ({
    page,
    browserName,
  }) => {
    // Safari tabs over text fields only unless Option is held.
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width, height });
    const panel = await openAnswer(page, await askingWorld(BADGE_QUESTIONS));
    const bar = barOf(panel);
    const focused = page.locator(':focus');
    const clear = async (target: Locator): Promise<void> => {
      expect((await edges(target)).bottom).toBeLessThanOrEqual((await edges(bar)).top);
      expect((await edges(target)).top).toBeGreaterThanOrEqual(0);
    };

    await panel.getByRole('link', { name: 'Open task' }).focus();
    const radios = panel.getByRole('radio', { name: /^Red/ });
    let reached = 0;
    while (reached < 3) {
      await page.keyboard.press(tab);
      await expect(focused).toHaveCount(1);
      if (await focused.evaluate((element) => element.closest('[data-pinned-panel]') !== null)) {
        break;
      }
      await clear(focused);
      if (await focused.evaluate((element) => element.matches('input[type=radio]'))) reached += 1;
    }
    expect(reached).toBe(3);

    await page.evaluate(() => window.scrollTo(0, 0));
    await radios.first().evaluate((element) => {
      element.focus({ preventScroll: true });
      const bottom = element.getBoundingClientRect().bottom;
      window.scrollBy(0, bottom - window.innerHeight + 40);
    });
    await page.keyboard.press('2');
    await clear(panel.getByRole('radio', { name: /^Blue/ }).first());
  });

  for (const [where, questions, foot] of [
    ['a short panel', QUESTION, false],
    ['the foot of a long panel', BADGE_QUESTIONS, true],
  ] as const) {
    test(`[web-608] the message of a refused answer covers no control of ${where} at ${width}${tag}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      const world = await askingWorld(questions);
      const panel = await openAnswer(page, world);
      world.failCommand = answerClientTaskRoute.path;
      for (const option of await panel.getByRole('radio', { name: /^Blue/ }).all()) {
        await option.check();
      }
      if (foot) await scrollRowBelowIntoView(page);

      await barOf(panel).getByRole('button', { name: 'Submit answer' }).click();

      await expect(panel.getByRole('alert')).toBeInViewport({ ratio: 1 });
      const toast = page.locator('.rumo-toasts > *').first();
      await expect(toast).toBeVisible();
      for (const control of [panel.getByRole('alert'), barOf(panel)]) {
        await expect
          .poll(async () => {
            const [message, other] = [await edges(toast), await edges(control)];
            return Math.min(message.bottom, other.bottom) - Math.max(message.top, other.top);
          })
          .toBeLessThanOrEqual(0);
      }
    });
  }
}

for (const [width, height, tag, sticks] of [
  [375, 812, '', true],
  [768, 1024, ' @desktop', true],
  [1280, 800, ' @desktop', false],
] as const) {
  test(`[web-606] with no question the reply bar ${sticks ? 'stays at the bottom' : 'ends the panel'} at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const world = await askingWorld();
    await world.seed({ id: 'says', title: 'Read this', status: 'needs-me' });
    await world.seedNotes('says', [
      { id: 's1', author: 'agent', body: Array(4).fill(LONG_MESSAGE).join('\n\n') },
    ]);
    await openListOn(page, '/list?status=needs-me', world);
    await page
      .getByRole('listitem', { name: 'Read this' })
      .getByRole('button', { name: 'Reply', exact: true })
      .click();
    const panel = page.getByRole('region', { name: 'Answer Read this' });
    const bar = barOf(panel);
    await expect(panel.getByText('Line 13').last()).toBeAttached();
    await panel
      .getByText('Line 3 ')
      .first()
      .evaluate((line) => line.scrollIntoView());

    if (sticks) expect((await edges(bar)).bottom).toBe(await floorOf(page));
    else expect((await edges(bar)).top).toBeGreaterThan(await floorOf(page));
  });
}

for (const [width, height, tag] of [
  [375, 812, ''],
  [1280, 800, ' @desktop'],
] as const) {
  test(`[web-610] after sending, the notice and the next title are in view at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const panel = await openAnswer(page, await askingWorld(BADGE_QUESTIONS));
    for (const option of await panel.getByRole('radio', { name: /^Blue/ }).all()) {
      await option.check();
    }

    // Read down to the last question, so that the row leaves with its start far above the window.
    await panel
      .getByRole('group', { name: /Which shape/ })
      .evaluate((card) => card.scrollIntoView({ block: 'start' }));

    await barOf(panel).getByRole('button', { name: 'Submit answer' }).click();

    await expect(panel).toHaveCount(0);
    const next = page.getByRole('link', { name: 'The row below' });
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.rumo-list-notice')).toBeInViewport({ ratio: 1 });
  });

  test(`[web-701] sending the recommended option as it stands opens the next question in view at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const recommended = QUESTION.map((entry) => ({
      ...entry,
      options: [{ label: 'Red', recommended: true }, { label: 'Blue' }],
    }));
    const world = await askingWorld(recommended);
    await world.seed({
      id: 'next',
      title: 'Pick a size',
      status: 'needs-me',
      overrides: { openQuestion: true },
    });
    await world.seedNotes('next', [
      { id: 'q2', author: 'agent', kind: 'question', body: 'Asked', questions: recommended },
    ]);
    const panel = await openAnswer(page, world);

    await barOf(panel).getByRole('button', { name: 'Submit answer' }).click();

    const next = page.getByRole('region', { name: 'Answer Pick a size' });
    await expect(next.getByRole('radio', { name: /Red/ })).toBeChecked();
    await expect(page.getByRole('link', { name: 'Pick a size' })).toBeInViewport({ ratio: 1 });
    const question = next.getByRole('group', { name: /Which colour/ });
    await expect(question).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => (await edges(question)).bottom <= (await edges(barOf(next))).top)
      .toBe(true);
  });

  test(`[web-615] the open row is bordered as Needs me and its message is at most 760 px at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const panel = await openAnswer(page, await askingWorld());
    const open = page.getByRole('listitem', { name: 'Pick a colour' });
    const closed = page.getByRole('listitem', { name: 'The row below' });

    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', colorScheme);
      const wanted = await open.evaluate((row) => {
        const probe = row.appendChild(document.createElement('span'));
        probe.style.color = 'var(--rumo-status-needs-me-border)';
        const { color } = getComputedStyle(probe);
        probe.remove();
        return color;
      });
      await expect(open).toHaveCSS('border-top-color', wanted);
      await expect(closed).not.toHaveCSS('border-top-color', wanted);
    }
    const message = (await panel.getByRole('article', { name: 'Agent note' }).boundingBox())!;
    expect(message.width).toBeLessThanOrEqual(760);
    if (width === 1280) expect(Math.round(message.width)).toBe(760);
  });
}

for (const [width, height, tag] of [
  [375, 812, ''],
  [1280, 800, ' @desktop'],
] as const) {
  test(`[web-611] a pull request line has its icon level with its link at ${width}${tag}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const world = await askingWorld();
    const pr = await seal(
      await OWNER_KEYS,
      bindings.pr('below'),
      'https://github.com/acme/rumo/pull/412',
    );
    Object.assign(
      world.tasks.find((task) => task.id === 'below')!,
      {
        prs: [{ id: 'pr1', pr, state: 'open' }],
      },
    );
    await openListOn(page, '/list?status=needs-me', world);
    const row = page.getByRole('listitem', { name: 'The row below' });
    await row.getByRole('button', { name: 'Reply', exact: true }).click();
    const link = row.getByRole('link', { name: 'acme/rumo#412' });
    const icon = link.locator('xpath=preceding-sibling::*[1]');

    const [ofLink, ofIcon] = [await edges(link), await edges(icon)];
    const ofText = await link.evaluate((anchor) => {
      const range = document.createRange();
      range.selectNodeContents(anchor);
      const { top, bottom } = range.getBoundingClientRect();
      return { top, bottom };
    });
    expect(Math.abs(ofText.top + ofText.bottom - ofIcon.top - ofIcon.bottom)).toBeLessThanOrEqual(
      2,
    );
    if (width === 375) {
      expect(ofLink.bottom - ofLink.top).toBeGreaterThanOrEqual(tokens.size['touch-target']);
    }
  });
}

for (const gap of [40, 350]) {
  test(`[web-600] two clicks on Submit answer ${gap} ms apart send one answer and stay on the List`, async ({
    page,
  }) => {
    const world = await askingWorld();
    const panel = await openAnswer(page, world);
    await panel.getByRole('radio', { name: /Blue/ }).check();
    const submit = panel.getByRole('button', { name: 'Submit answer' });
    await submit.scrollIntoViewIfNeeded();
    const box = (await submit.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.mouse.click(x, y);
    // The gap is what is under test: how long after the first press the second one lands.
    await page.waitForTimeout(gap);
    await page.mouse.click(x, y);

    await expect(page.getByRole('listitem', { name: 'Pick a colour' })).toHaveCount(0);
    expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1);
    expect(new URL(page.url()).pathname).toBe('/list');
  });
}

test('[web-605] Esc closes the panel after a refused answer sent with Enter on its button @desktop', async ({
  page,
}) => {
  const world = await askingWorld();
  const panel = await openAnswer(page, world);
  world.failCommand = answerClientTaskRoute.path;
  await panel.getByRole('radio', { name: /Blue/ }).check();
  const submit = barOf(panel).getByRole('button', { name: 'Submit answer' });

  await submit.focus();
  await page.keyboard.press('Enter');

  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(submit).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('[web-594] a refused answer is in view from the bottom of a panel taller than the window', async ({
  page,
}) => {
  const world = await askingWorld(BADGE_QUESTIONS);
  await page.setViewportSize({ width: 375, height: 600 });
  const panel = await openAnswer(page, world);
  expect((await panel.boundingBox())!.height).toBeGreaterThan(600);
  world.failCommand = answerClientTaskRoute.path;
  for (const option of await panel.getByRole('radio', { name: /^Blue/ }).all()) {
    await option.check();
  }

  await panel.getByRole('button', { name: 'Submit answer' }).click();

  await expect(panel.getByRole('alert')).toBeInViewport({ ratio: 1 });
});
