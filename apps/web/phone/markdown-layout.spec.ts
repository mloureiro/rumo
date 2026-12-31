import { expect, test, type Locator, type Page } from '@playwright/test';

import { PhoneWorld, serve, unlock } from './world.js';

const TABLE = '| name | size |\n| --- | ---: |\n| a | 1 |\n| b | 2 |';
const TAIL = Array.from(
  { length: 10 },
  (_, index) => `Closing paragraph ${index + 1} of the message, long enough to take a line.`,
).join('\n\n');
const SENTINEL = 'Closing paragraph 10';
const FIRST_BLOCKS: ReadonlyArray<readonly [string, string]> = [
  ['a table', TABLE],
  ['a fenced code block', '```ts\nconst answer = 42;\nconst more = 43;\nconst last = 44;\n```'],
  ['a heading and a paragraph', '## The palette\n\nWhat each choice costs, in short.'],
];

async function openPrompt(page: Page, prompt: string): Promise<void> {
  const world = new PhoneWorld();
  await world.seed({ id: 'task-cut', title: 'Cut prompt', status: 'todo', prompt });
  await world.seedNotes('task-cut', [{ id: 'n1', author: 'agent', body: 'A note after it' }]);
  await serve(page.context(), world);
  await page.goto('/tasks/task-cut');
  await unlock(page);
  await expect(page.getByRole('heading', { name: 'Cut prompt' })).toBeVisible();
}

async function openList(page: Page, message: string): Promise<Locator> {
  const world = new PhoneWorld();
  await world.seed({
    id: 'asks',
    title: 'Pick a colour',
    status: 'needs-me',
    overrides: { openQuestion: true },
  });
  await world.seedNotes('asks', [
    { id: 'm1', author: 'agent', body: message },
    {
      id: 'q1',
      author: 'agent',
      kind: 'question',
      body: 'Asked',
      questions: [
        {
          header: 'Colour',
          question: 'Which colour?',
          options: [{ label: 'Red' }, { label: 'Blue' }],
        },
      ],
    },
  ]);
  await serve(page.context(), world);
  await page.goto('/list?status=needs-me');
  await unlock(page);
  await page
    .getByRole('listitem', { name: 'Pick a colour' })
    .getByRole('button', { name: 'Answer', exact: true })
    .click();
  return page.getByRole('region', { name: 'Answer Pick a colour' });
}

interface Cut {
  readonly height: number;
  readonly line: number;
  readonly sentinelBottom: number;
  readonly bottom: number;
}

const measureCut = (body: Locator): Promise<Cut> =>
  body.evaluate((element, sentinel) => {
    const rect = element.getBoundingClientRect();
    const target = [...element.querySelectorAll('p')].find((paragraph) =>
      paragraph.textContent?.startsWith(sentinel),
    );
    return {
      height: rect.height,
      line: parseFloat(getComputedStyle(element).lineHeight),
      sentinelBottom: target?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY,
      bottom: rect.bottom,
    };
  }, SENTINEL);

test('[web-648] a collapsed prompt with a heading before its code block shows the first line whole', async ({
  page,
}) => {
  await openPrompt(
    page,
    `## Setup\n\nRun this first.\n\n\`\`\`sh\npnpm install\n\`\`\`\n\n${TAIL}`,
  );
  await expect(page.getByRole('button', { name: 'Show full prompt' })).toBeVisible();
  const body = page.locator('.rumo-task-prompt-body[data-collapsed]');
  const line = await body.getByText('Run this first.').boundingBox();
  const cut = await measureCut(body);
  expect(line!.y + line!.height).toBeLessThanOrEqual(cut.bottom + 0.5);
  expect(cut.height).toBeLessThanOrEqual(cut.line * 3 + 1);
});

for (const [name, first] of FIRST_BLOCKS) {
  const source = `${first}\n\n${TAIL}`;

  test(`[web-648] a collapsed prompt that opens with ${name} still cuts and expands`, async ({
    page,
  }) => {
    await openPrompt(page, source);
    const show = page.getByRole('button', { name: 'Show full prompt' });
    await expect(show).toBeVisible();
    const cut = await measureCut(page.locator('.rumo-task-prompt-body[data-collapsed]'));
    expect(cut.height).toBeLessThanOrEqual(cut.line * 3 + 1);
    expect(cut.sentinelBottom).toBeGreaterThan(cut.bottom);

    await show.click();
    await expect(page.getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const open = await measureCut(page.locator('.rumo-task-prompt-body'));
    expect(open.height).toBeGreaterThan(cut.height);
    expect(open.sentinelBottom).toBeLessThanOrEqual(open.bottom);
  });

  test(`[web-648] a collapsed List message that opens with ${name} still cuts and expands`, async ({
    page,
  }) => {
    const panel = await openList(page, source);
    const show = panel.getByRole('button', { name: 'Show full message' });
    await expect(show).toBeVisible();
    const cut = await measureCut(panel.locator('.rumo-task-prompt-body[data-collapsed]'));
    expect(cut.height).toBeLessThanOrEqual(cut.line * 3 + 1);
    expect(cut.sentinelBottom).toBeGreaterThan(cut.bottom);

    await show.click();
    await expect(panel.getByRole('button', { name: 'Show less' })).toBeVisible();
    const open = await measureCut(panel.locator('.rumo-task-prompt-body'));
    expect(open.height).toBeGreaterThan(cut.height);
    expect(open.sentinelBottom).toBeLessThanOrEqual(open.bottom);
  });
}

const CLIPPED_SOURCE = `\`\`\`sh\npnpm install\n\`\`\`\n\nRead [the guide](https://example.com/guide) first.\n\n\`\`\`ts\nconst clipped = 1;\n\`\`\`\n\n${TABLE}\n\n${TAIL}`;
const MAX_TABS = 40;
const macWebkitStop = (page: Page): boolean =>
  process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit';

interface Stop {
  readonly inBody: boolean;
  readonly isShow: boolean;
  readonly label: string;
  readonly wholeInside: boolean;
  readonly scrollTop: number;
}

const focusedStop = (body: Locator): Promise<Stop> =>
  body.evaluate((element) => {
    const active = document.activeElement;
    const rect = active?.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return {
      inBody: active !== null && element.contains(active),
      isShow: active?.getAttribute('aria-controls') === element.id,
      label: active?.getAttribute('aria-label') ?? active?.textContent ?? '',
      wholeInside:
        rect !== undefined &&
        rect.top >= box.top - 0.5 &&
        rect.bottom <= box.bottom + 0.5 &&
        rect.left >= box.left - 0.5 &&
        rect.right <= box.right + 0.5,
      scrollTop: element.scrollTop,
    };
  });

async function tabThroughCollapsed(page: Page, body: Locator): Promise<readonly Stop[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const inside: Stop[] = [];
  for (let press = 0; press < MAX_TABS; press += 1) {
    await page.keyboard.press(macWebkitStop(page) ? 'Alt+Tab' : 'Tab');
    const stop = await focusedStop(body);
    if (stop.inBody) inside.push(stop);
    if (stop.isShow) return inside;
  }
  throw new Error('Tab never reached the Show button');
}

async function expectFocusStaysInsideBox(page: Page, body: Locator, show: Locator): Promise<void> {
  const stops = await tabThroughCollapsed(page, body);
  expect(stops.some((stop) => stop.label === 'Copy code')).toBe(true);
  for (const stop of stops) {
    expect(stop.wholeInside).toBe(true);
    expect(stop.scrollTop).toBe(0);
  }
  await expect(body.locator('[data-clipped-tabindex]').first()).toBeAttached();

  const head = body.locator('.markdown-code-head').first();
  await head.getByRole('button', { name: 'Copy code' }).click();
  await expect(head.getByRole('status')).toHaveText('Copied.');

  await show.click();
  await expect(body.locator('[data-clipped-tabindex]')).toHaveCount(0);
  await expect(body.getByRole('link', { name: 'the guide' })).not.toHaveAttribute('tabindex');
  await expect(body.locator('pre').last()).toHaveAttribute('tabindex', '0');
  await expect(body.getByRole('region', { name: 'Table' })).toHaveAttribute('tabindex', '0');

  await page.getByRole('button', { name: 'Show less' }).click();
  await expect(body.locator('[data-clipped-tabindex]').first()).toBeAttached();
  await expect(body.getByRole('link', { name: 'the guide' })).toHaveAttribute('tabindex', '-1');
}

async function allowCopy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.resolve() },
      configurable: true,
    });
  });
}

test('[web-760] Tab in a collapsed prompt never lands on a control outside its visible box', async ({
  page,
}) => {
  await allowCopy(page);
  await openPrompt(page, CLIPPED_SOURCE);
  const show = page.getByRole('button', { name: 'Show full prompt' });
  await expect(show).toBeVisible();
  await expectFocusStaysInsideBox(page, page.locator('.rumo-task-prompt-body'), show);
});

test('[web-760] Tab in a collapsed prompt of plain paragraphs skips a link below the two-line cut', async ({
  page,
}) => {
  await openPrompt(
    page,
    `First line of the prompt.\n\nSecond line of the prompt.\n\nRead [the guide](https://example.com/guide) next.\n\n${TAIL}`,
  );
  const show = page.getByRole('button', { name: 'Show full prompt' });
  await expect(show).toBeVisible();
  const body = page.locator('.rumo-task-prompt-body');
  expect(await tabThroughCollapsed(page, body)).toEqual([]);
  await expect(body.getByRole('link', { name: 'the guide' })).toHaveAttribute('tabindex', '-1');
  expect((await focusedStop(body)).scrollTop).toBe(0);

  await show.click();
  await expect(body.locator('[data-clipped-tabindex]')).toHaveCount(0);
  await expect(body.getByRole('link', { name: 'the guide' })).not.toHaveAttribute('tabindex');
});

test('[web-760] Tab in a collapsed List message never lands on a control outside its visible box', async ({
  page,
}) => {
  await allowCopy(page);
  const panel = await openList(page, CLIPPED_SOURCE);
  const show = panel.getByRole('button', { name: 'Show full message' });
  await expect(show).toBeVisible();
  await expectFocusStaysInsideBox(page, panel.locator('.rumo-task-prompt-body'), show);
});
