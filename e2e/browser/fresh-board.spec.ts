import { mkdirSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { enrolledMachine } from '../src/fixtures/machines.js';
import { useBoard } from '../src/harness/playwright.js';
import {
  BOARD_NAMES,
  UI_TIMEOUT_MS,
  boardLink,
  card,
  openBoard,
  seedAccount,
  uniqueTitle,
} from '../src/steps/board.js';
import { newTaskDialog, pickAnyMachine } from '../src/steps/new-task-dialog.js';
import { eventually } from '../src/steps/polling.js';

test.describe('a fresh board runs its first task', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['projects', 'directories'],
    auth: 'no-login',
  });

  test('[web-111] with no directory New task is blocked, the project page adds one through the CLI and Any machine then runs the task in it', async ({
    page,
  }) => {
    const board = harness.board;
    const account = await seedAccount(board);
    const machine = await enrolledMachine(board, account.user, {
      key: account.key,
      name: 'fresh-machine',
      actsAsOwner: true,
    });
    const folder = machine.tmp.path('fresh-work');
    mkdirSync(folder, { recursive: true });
    const title = uniqueTitle('first task');

    await openBoard(page, account);
    await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
    const dialog = newTaskDialog(page);
    await dialog.getByLabel(BOARD_NAMES.prompt).fill(`${title}\n#stub: done`);
    await dialog.getByLabel(BOARD_NAMES.title).fill(title);
    await expect(dialog.getByRole('button', { name: BOARD_NAMES.create })).toBeDisabled({
      timeout: UI_TIMEOUT_MS,
    });
    await dialog.getByRole('link', { name: /^add a directory$/i }).click();

    await expect(page).toHaveURL(/\/settings\/projects\//);
    const form = page.getByRole('form', { name: /^add directory$/i });
    await form.getByLabel('Folder').fill(folder);
    await form.getByRole('button', { name: /^add directory$/i }).click();
    await expect(page.getByText(/^waiting for fresh-machine/i)).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });

    const tick = await machine.cli(['internal', 'dispatch'], { timeoutMs: 60_000 });
    expect(tick.code, `${tick.stdout}${tick.stderr}`).toBe(0);
    await expect(page.getByText(/^waiting for fresh-machine/i)).toBeHidden({
      timeout: UI_TIMEOUT_MS,
    });
    await expect(page.getByRole('cell', { name: folder, exact: true })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });

    await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
    await dialog.getByLabel(BOARD_NAMES.prompt).fill(`${title}\n#stub: done`);
    await dialog.getByLabel(BOARD_NAMES.title).fill(title);
    await pickAnyMachine(page);
    await dialog.getByRole('button', { name: BOARD_NAMES.create }).click();
    await boardLink(page).first().click();
    await expect(card(page, title)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    const claimed = await eventually(
      async () => {
        await machine.cli(['internal', 'dispatch'], { timeoutMs: 60_000 });
        const { tasks } = await account.user.ok('client.tasks.list', {});
        return tasks[0];
      },
      (task) => task !== undefined && task.directoryId !== null,
      { label: 'the CLI claiming the task into the added directory', timeoutMs: 90_000 },
    );
    expect(claimed?.machine).toBe('fresh-machine');
    const listed = await account.user.ok('client.directories.list', { machine: 'fresh-machine' });
    expect(listed.directories.map((entry) => entry.id)).toEqual([claimed?.directoryId]);
  });
});
