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
  unlockIfAsked,
} from '../src/steps/board.js';
import { newTaskDialog, pickAnyMachine } from '../src/steps/new-task-dialog.js';
import { registerDirectory } from '../src/steps/directories.js';
import { eventually } from '../src/steps/polling.js';
import { createProject } from '../src/steps/worker.js';

test.describe('a fresh board runs its first task', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['projects', 'directories'],
    auth: 'no-login',
  });

  test('[web-111] with no directory New task is blocked, the machine declares one and Any machine then runs the task in it', async ({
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

    const declared = await machine.cli(['dirs', 'add', folder]);
    expect(declared.code, `${declared.stdout}${declared.stderr}`).toBe(0);
    await page.reload();
    await unlockIfAsked(page, account.key.passphrase);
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

  test('[web-276] a folder a machine declared joins a second project from its Add directory', async ({
    page,
  }) => {
    const board = harness.board;
    const account = await seedAccount(board);
    const machine = await enrolledMachine(board, account.user, {
      key: account.key,
      name: 'declaring-machine',
      actsAsOwner: true,
    });
    const folder = await registerDirectory(machine, account.key, 'declared-work');
    const projectId = await createProject(account.user, account.key, uniqueTitle('second'));

    await openBoard(page, account);
    await page.goto(`${board.url}/settings/projects/${projectId}`);
    await unlockIfAsked(page, account.key.passphrase);
    await page.getByRole('button', { name: /^add directory$/i }).click();
    await page
      .getByRole('option', { name: new RegExp(folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
      .click();

    await expect(page.getByRole('cell', { name: folder, exact: true })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    const listed = await account.user.ok('client.directories.list', {
      machine: 'declaring-machine',
    });
    expect(listed.directories.map((entry) => entry.projectId)).toEqual([projectId]);
  });
});
