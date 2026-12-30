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
