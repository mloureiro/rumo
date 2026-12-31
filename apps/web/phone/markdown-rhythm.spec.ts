import { expect, test, type Locator, type Page } from '@playwright/test';

import { PhoneWorld, serve, unlock } from './world.js';

type Surface = 'bubble' | 'prompt' | 'polish';

const SURFACES: readonly Surface[] = ['bubble', 'prompt', 'polish'];
const SUBJECT = 'Subject';

const BLOCKS = [
  'Intro paragraph.',
  '- one\n- two',
  '> quoted',
  '```ts\nconst code = 1;\n```',
  '| a | b |\n| - | - |\n| 1 | 2 |',
  'Closing paragraph.',
].join('\n\n');

const HEADINGS = [
  'Lead paragraph.',
  ...[1, 2, 3, 4, 5, 6].flatMap((level) => [`${'#'.repeat(level)} Level ${level}`, 'Body text.']),
].join('\n\n');

const ENDINGS: ReadonlyArray<readonly [string, string, string]> = [
  ['a quote', '> first\n>\n> second', 'blockquote > p:last-child'],
  ['footnotes', 'claim[^1]\n\n[^1]: the source', 'section[data-footnotes] li p'],
  [
    'a list item with a code block',
    '- item\n- last\n\n  ```ts\n  const code = 1;\n  ```',
    'li .markdown-code',
  ],
];

async function openSurface(page: Page, surface: Surface, source: string): Promise<Locator> {
  const world = new PhoneWorld();
  if (surface === 'polish') {
    await world.seed({ id: 'parent', title: 'Rough', status: 'backlog', prompt: 'rough notes' });
    await world.seed({
      id: 'task-s',
      title: SUBJECT,
      status: 'needs-me',
      overrides: { parentId: 'parent' },
    });
    world.parentOf.set('task-s', 'parent');
    await world.seedNotes('task-s', [
      {
        id: 'p1',
        author: 'agent',
        kind: 'polish',
        body: JSON.stringify({ target: 'parent', title: 'Sharper', prompt: source }),
      },
    ]);
  } else {
    await world.seed({
      id: 'task-s',
      title: SUBJECT,
      status: 'todo',
      prompt: surface === 'prompt' ? source : 'Short prompt',
    });
    if (surface === 'bubble') {
      await world.seedNotes('task-s', [{ id: 'n1', author: 'agent', body: source }]);
    }
  }
  await serve(page.context(), world);
  await page.goto('/tasks/task-s');
  await unlock(page);
  await expect(page.getByRole('heading', { level: 1, name: SUBJECT })).toBeVisible();
  const markdown = {
    bubble: page.locator('.rumo-task-bubble .markdown'),
    prompt: page.locator('.rumo-task-prompt .markdown'),
    polish: page.locator('.rumo-task-polish-diff dd .markdown'),
  }[surface].last();
  await expect(markdown).toBeVisible();
  return markdown;
}

const resolved = (page: Page, property: 'fontSize' | 'marginTop', value: string): Promise<number> =>
  page.evaluate(
    ([name, expression]) => {
      const probe = document.createElement('span');
      probe.style.setProperty(name === 'fontSize' ? 'font-size' : 'margin-top', expression ?? '');
      document.body.append(probe);
      const style = getComputedStyle(probe);
      const size = parseFloat(name === 'fontSize' ? style.fontSize : style.marginTop);
      probe.remove();
      return size;
    },
    [property, value],
  );

const resolvedColor = (page: Page, value: string): Promise<string> =>
  page.evaluate((expression) => {
    const probe = document.createElement('span');
    probe.style.setProperty('color', expression);
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, value);

interface Box {
  readonly top: number;
  readonly bottom: number;
}

const boxes = (container: Locator, selector: string): Promise<Box[]> =>
  container.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return { top, bottom };
    }),
  );

const contentBottom = (markdown: Locator): Promise<number> =>
  markdown.evaluate((element) => {
    const parent = element.parentElement!;
    const style = getComputedStyle(parent);
    return (
      parent.getBoundingClientRect().bottom -
      parseFloat(style.paddingBottom) -
      parseFloat(style.borderBottomWidth)
    );
  });

const contentTop = (markdown: Locator): Promise<number> =>
  markdown.evaluate((element) => {
    const parent = element.parentElement!;
    const style = getComputedStyle(parent);
    const before = element.previousElementSibling;
    if (before !== null) return before.getBoundingClientRect().bottom;
    return (
      parent.getBoundingClientRect().top +
      parseFloat(style.paddingTop) +
      parseFloat(style.borderTopWidth)
    );
  });

for (const viewport of ['', ' @desktop']) {
  for (const surface of SURFACES) {
    test.describe(`markdown rhythm in the ${surface}${viewport}`, () => {
      test(`[web-643] blocks sit 12 px apart and the message has no outer margin${viewport}`, async ({
        page,
      }) => {
        const markdown = await openSurface(page, surface, BLOCKS);
        const gap = await resolved(page, 'marginTop', 'var(--rumo-space-3)');
        expect(gap).toBe(12);

        const blocks = await boxes(markdown, ':scope > *');
        expect(blocks).toHaveLength(6);
        for (let index = 1; index < blocks.length; index += 1) {
          const gapBetween = blocks[index]!.top - blocks[index - 1]!.bottom;
          expect(Math.abs(gapBetween - gap)).toBeLessThanOrEqual(0.5);
        }
        expect(Math.abs(blocks[0]!.top - (await contentTop(markdown)))).toBeLessThanOrEqual(0.5);
        expect(
          Math.abs((await contentBottom(markdown)) - blocks[blocks.length - 1]!.bottom),
        ).toBeLessThanOrEqual(0.5);
      });

      test(`[web-643] h1 to h4 read apart by size, colour and weight, h5 and h6 look as h4, and none is larger than the task title${viewport}`, async ({
        page,
      }) => {
        const markdown = await openSurface(page, surface, HEADINGS);
        const title = await page
          .getByRole('heading', { level: 1, name: SUBJECT })
          .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
        const body = await markdown
          .locator('p')
          .first()
          .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
        const strong = await resolvedColor(page, 'var(--rumo-text-strong)');
        const muted = await resolvedColor(page, 'var(--rumo-text-muted)');
        const expected = [
          {
            size: await resolved(page, 'fontSize', 'var(--rumo-text-heading)'),
            weight: '600',
            color: strong,
          },
          {
            size: await resolved(page, 'fontSize', 'var(--rumo-text-body)'),
            weight: '600',
            color: strong,
          },
          { size: body, weight: '600', color: muted },
          { size: body, weight: '400', color: muted },
          { size: body, weight: '400', color: muted },
          { size: body, weight: '400', color: muted },
        ];
        expect(strong).not.toBe(muted);

        for (const [index, rule] of expected.entries()) {
          const heading = markdown.getByRole('heading', { name: `Level ${index + 1}` });
          const style = await heading.evaluate((element) => {
            const computed = getComputedStyle(element);
            return {
              size: parseFloat(computed.fontSize),
              weight: computed.fontWeight,
              color: computed.color,
            };
          });
          expect(style).toEqual(rule);
          expect(style.size).toBeLessThanOrEqual(title);
        }
      });

      test(`[web-643] headings keep their own space and the first heading of a message has none above${viewport}`, async ({
        page,
      }) => {
        const markdown = await openSurface(page, surface, HEADINGS);
        const tokens = {
          s1: await resolved(page, 'marginTop', 'var(--rumo-space-1)'),
          s2: await resolved(page, 'marginTop', 'var(--rumo-space-2)'),
          s3: await resolved(page, 'marginTop', 'var(--rumo-space-3)'),
          s4: await resolved(page, 'marginTop', 'var(--rumo-space-4)'),
        };
        const margins = async (level: number): Promise<readonly number[]> =>
          markdown.getByRole('heading', { name: `Level ${level}` }).evaluate((element) => {
            const style = getComputedStyle(element);
            return [parseFloat(style.marginTop), parseFloat(style.marginBottom)];
          });

        expect(await margins(1)).toEqual([tokens.s4, tokens.s2]);
        expect(await margins(2)).toEqual([tokens.s4, tokens.s2]);
        for (const level of [3, 4, 5, 6]) {
          expect(await margins(level)).toEqual([tokens.s3, tokens.s1]);
        }
      });

      test(`[web-643] a message that opens with a heading or a quote adds no space above${viewport}`, async ({
        page,
      }) => {
        const markdown = await openSurface(page, surface, '> # Opening\n\nBody text.');
        const [quote] = await boxes(markdown, 'blockquote');
        const [heading] = await boxes(markdown, 'h1');
        const top = await contentTop(markdown);
        expect(Math.abs(quote!.top - top)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(heading!.top - top)).toBeLessThanOrEqual(0.5);
      });

      for (const [name, source, last] of ENDINGS) {
        test(`[web-643] a message ending in ${name} adds no space below${viewport}`, async ({
          page,
        }) => {
          const markdown = await openSurface(page, surface, `Lead.\n\n${source}`);
          const [box] = await boxes(markdown, last);
          expect(box).toBeDefined();
          expect((await contentBottom(markdown)) - box!.bottom).toBeLessThanOrEqual(0.5);
        });
      }

      test(`[web-643] a list that opens and ends the message keeps the space inside its items${viewport}`, async ({
        page,
      }) => {
        const markdown = await openSurface(
          page,
          surface,
          '- one\n- ### Two\n- three\n\n  ```ts\n  const code = 1;\n  ```\n- four',
        );
        const gap = await resolved(page, 'marginTop', 'var(--rumo-space-3)');
        expect(
          await markdown
            .locator('h3')
            .evaluate((element) => parseFloat(getComputedStyle(element).marginTop)),
        ).toBe(gap);
        const [code] = await boxes(markdown, 'li .markdown-code');
        const [last] = await boxes(markdown, 'li:last-child');
        expect(Math.abs(last!.top - code!.bottom - gap)).toBeLessThanOrEqual(0.5);
      });

      test(`[web-643] a plain item in a task list keeps its bullet and indent${viewport}`, async ({
        page,
      }) => {
        const markdown = await openSurface(page, surface, '- [x] shipped\n- plain\n- [ ] pending');
        const list = markdown.locator('ul');
        const plain = markdown.locator('li', { hasText: 'plain' });
        const task = markdown.locator('li', { hasText: 'shipped' });

        expect(await plain.evaluate((element) => getComputedStyle(element).listStyleType)).toBe(
          'disc',
        );
        expect(await task.evaluate((element) => getComputedStyle(element).listStyleType)).toBe(
          'none',
        );
        expect(
          await list.evaluate((element) =>
            parseFloat(getComputedStyle(element).paddingInlineStart),
          ),
        ).toBe(await resolved(page, 'marginTop', 'var(--rumo-space-6)'));
      });
    });
  }
}

test('[web-643] a list of task items only has no bullet and no indent', async ({ page }) => {
  const markdown = await openSurface(page, 'bubble', '- [x] shipped\n- [ ] pending');

  expect(
    await markdown
      .locator('ul')
      .evaluate((element) => parseFloat(getComputedStyle(element).paddingInlineStart)),
  ).toBe(0);
  expect(
    await markdown
      .locator('li')
      .first()
      .evaluate((element) => getComputedStyle(element).listStyleType),
  ).toBe('none');
});

for (const viewport of ['', ' @desktop']) {
  test(`[web-643] the polish card keeps paragraphs apart and struck text in its line${viewport}`, async ({
    page,
  }) => {
    const markdown = await openSurface(
      page,
      'polish',
      'First paragraph.\n\nSecond has ~~struck~~ words.\n\nThird.',
    );

    const paragraphs = await boxes(markdown, ':scope > p');
    expect(paragraphs).toHaveLength(3);
    for (let index = 1; index < paragraphs.length; index += 1) {
      expect(
        Math.abs(paragraphs[index]!.top - paragraphs[index - 1]!.bottom - 12),
      ).toBeLessThanOrEqual(0.5);
    }
    const struck = markdown.locator('del');
    expect(await struck.evaluate((element) => getComputedStyle(element).display)).toBe('inline');
    const [line] = await boxes(markdown, 'p:nth-of-type(2)');
    const [word] = await boxes(markdown, 'del');
    expect(word!.top).toBeGreaterThanOrEqual(line!.top - 0.5);
    expect(word!.bottom).toBeLessThanOrEqual(line!.bottom + 0.5);

    const previous = page.locator('.rumo-task-polish-diff dd > del').last();
    expect(await previous.evaluate((element) => getComputedStyle(element).display)).toBe('block');
  });
}
