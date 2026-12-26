import { expect, test, type Page } from '@playwright/test';
import type { PRIORITIES } from '@rumo/contract';

import { createTask } from '../src/fixtures/tasks.js';
import { useBoard } from '../src/harness/playwright.js';
import {
  UI_TIMEOUT_MS,
  column,
  columnHead,
  openBoard,
  rail,
  seedAccount,
  uniqueTitle,
  type Account,
} from '../src/steps/board.js';
import { createProject } from '../src/steps/worker.js';

type Priority = (typeof PRIORITIES)[number];
type Box = 'todo' | 'backlog';

const PRIORITY_OF: Record<string, Priority> = { u: 'urgent', h: 'high', n: 'normal', l: 'low' };
const LATER = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

interface Row {
  readonly name: string;
  readonly todo: string;
  readonly mover: string;
  readonly from: Box;
  readonly above?: string;
  readonly bar?: true;
  readonly place: string;
}

const ROWS: readonly Row[] = [
  {
    name: 'between two of the same priority',
    todo: 'n1 n2 n3',
    mover: 'n9',
    from: 'backlog',
    above: 'n2',
    place: '2 of 4',
  },
  {
    name: 'reordered down inside Todo',
    todo: 'n1 n2 n3',
    mover: 'n1',
    from: 'todo',
    place: '3 of 3',
  },
  {
    name: 'reordered up inside Todo',
    todo: 'n1 n2 n3',
    mover: 'n3',
    from: 'todo',
    above: 'n1',
    place: '1 of 3',
  },
  {
    name: 'raised above higher cards',
    todo: 'h1 h2 n3',
    mover: 'n9',
    from: 'backlog',
    above: 'h2',
    place: '2 of 4',
  },
  {
    name: 'lowered below lower cards',
    todo: 'n1 l2 l3',
    mover: 'h9',
    from: 'backlog',
    above: 'l3',
    place: '3 of 4',
  },
  {
    name: 'low between High and Normal',
    todo: 'h1 n2',
    mover: 'l9',
    from: 'backlog',
    above: 'n2',
    place: '2 of 3',
  },
  { name: 'at the very end', todo: 'h1 n2 l3', mover: 'n9', from: 'backlog', place: '4 of 4' },
  { name: 'on an empty box', todo: '', mover: 'h9', from: 'backlog', place: '1 of 1' },
  {
    name: 'above the delayed cards',
    todo: 'n1 n2D',
    mover: 'n9',
    from: 'backlog',
    place: '2 of 3',
  },
  {
    name: 'between cards of another project',
    todo: 'h1@work h2@work n3',
    mover: 'n9',
    from: 'backlog',
    above: 'h2',
    place: '2 of 4',
  },
  {
    name: 'at the end of a two project box',
    todo: 'n1 h2@work n3',
    mover: 'n9',
    from: 'backlog',
    place: '4 of 4',
  },
  {
    name: 'between the two projects',
    todo: 'n1 n2 n3@work',
    mover: 'n9',
    from: 'backlog',
    above: 'n2',
    place: '3 of 4',
  },
  {
    name: 'with neither neighbour of its priority',
    todo: 'h1@work l2@work',
    mover: 'n9',
    from: 'backlog',
    above: 'l2',
    place: '2 of 3',
  },
  {
    name: 'first among two projects',
    todo: 'n1@work n2',
    mover: 'n9',
    from: 'backlog',
    above: 'n1',
    place: '1 of 3',
  },
  {
    name: 'between two cards that share a position',
    todo: 'n1 n2@work',
    mover: 'n9',
    from: 'backlog',
    above: 'n2',
    place: '2 of 3',
  },
  {
    name: 'on the Todo bar before it opens',
    todo: 'h1 n2 l3',
    mover: 'n9',
    from: 'backlog',
    bar: true,
    place: '3 of 4',
  },
];

test.describe('the place a drag shows', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['projects', 'cross-project-order'],
    auth: 'no-login',
  });

  const listed = async (account: Account) => (await account.user.ok('client.tasks.list', {})).tasks;

  async function seeded(account: Account, row: Row) {
    for (const task of await listed(account))
      await account.user.ok('client.tasks.set-closed', { id: task.id, closed: true });
    // New projects number their orders from the start, so neighbours of the two can share a position.
    const projects = {
      home: await createProject(account.user, account.key, uniqueTitle('Home')),
      work: await createProject(account.user, account.key, uniqueTitle('Work')),
    };
    const cards = new Map<string, { id: string; title: string }>();
    const add = async (spec: string, status: Box): Promise<{ id: string; title: string }> => {
      const [, name = '', delayed, work] = /^([uhnl]\d*)(D?)(?:@(work))?$/.exec(spec) ?? [];
      const known = cards.get(name);
      if (known !== undefined) return known;
      const title = uniqueTitle(name);
      const { id } = await createTask(harness.board, account.user, account.key, {
        title,
        prompt: title,
        status,
        priority: PRIORITY_OF[name.charAt(0)] as Priority,
        project: work === undefined ? projects.home : projects.work,
      });
      if (delayed === 'D')
        await account.user.ok('client.tasks.set-not-before', { id, notBefore: LATER });
      cards.set(name, { id, title });
      return { id, title };
    };
    for (const spec of row.todo.split(' ').filter(Boolean)) await add(spec, 'todo');
    const mover = await add(row.mover, row.from);
    return { cards, mover };
  }

  const boxOf = async (page: Page, title: string) => {
    const found = await page.getByRole('article').filter({ hasText: title }).first().boundingBox();
    if (found === null) throw new Error(`${title} has no box`);
    return found;
  };

  for (const row of ROWS) {
    test(`[web-502] the label is what the server does with a card ${row.name}`, async ({
      page,
    }) => {
      const account = await seedAccount(harness.board);
      const { cards, mover } = await seeded(account, row);
      await page.setViewportSize({ width: 1280, height: 1000 });
      await openBoard(page, account);
      for (const card of cards.values())
        await expect(page.getByRole('article').filter({ hasText: card.title })).toBeVisible({
          timeout: UI_TIMEOUT_MS,
        });

      if (row.bar === true) {
        await columnHead(page, 'todo').hover();
        await column(page, 'todo').getByRole('button', { name: 'Collapse Todo' }).click();
      }

      const from = await boxOf(page, mover.title);
      await page.mouse.move(from.x + from.width / 2, from.y + 10);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2 + 8, from.y + 18, { steps: 4 });
      const label = page.locator('.rumo-drag-label');
      await expect(async () => {
        if (row.bar === true) {
          await page.mouse.move(from.x + from.width / 2, from.y + 18);
          const closed = await rail(page, 'todo').boundingBox();
          await page.mouse.move(closed!.x + closed!.width / 2, closed!.y + 20, { steps: 4 });
        } else if (row.above === undefined) {
          const rest = await column(page, 'todo').boundingBox();
          await page.mouse.move(rest!.x + rest!.width / 2, rest!.y + rest!.height - 4, {
            steps: 8,
          });
        } else {
          const box = await boxOf(page, cards.get(row.above)!.title);
          await page.mouse.move(box.x + box.width / 2, box.y + 14, { steps: 8 });
        }
        await expect(label).toContainText(`${row.place} · `, { timeout: 500 });
      }).toPass({ timeout: UI_TIMEOUT_MS });

      const shown = /(\d+) of (\d+) · (?:becomes|stays) (\w+)/.exec(await label.innerText());
      if (shown === null) throw new Error('the label names no place');
      const moved = page.waitForResponse((response) => response.url().endsWith('/tasks/move'));
      await page.mouse.up();
      expect((await moved).ok()).toBe(true);

      const todo = (await listed(account)).filter((task) => task.status === 'todo');
      expect({
        place: todo.findIndex((task) => task.id === mover.id) + 1,
        total: todo.length,
        priority: todo.find((task) => task.id === mover.id)?.priority,
      }).toEqual({
        place: Number(shown[1]),
        total: Number(shown[2]),
        priority: shown[3]?.toLowerCase(),
      });
    });
  }
});
