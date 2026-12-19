import { mkdirSync } from 'node:fs';

import { expect, test } from '@playwright/test';

import { machineTmp, setGrant, writeSecretFile } from '../src/fixtures/machines.js';
import { runCli } from '../src/harness/cli.js';
import { useBoard } from '../src/harness/playwright.js';
import {
  BOARD_NAMES,
  UI_TIMEOUT_MS,
  seedAccount,
  uniqueTitle,
  unlockIfAsked,
} from '../src/steps/board.js';
import { newTaskDialog } from '../src/steps/new-task-dialog.js';
import { eventually } from '../src/steps/polling.js';
import { initArgs } from '../src/steps/profiles.js';

const TOKEN_TEXT = /abm_[A-Za-z0-9_-]{43}/;
const DATA_KEY_TEXT = /abk1_[A-Za-z0-9_-]{43}/;
const MACHINE = 'guide-machine';
const DISPATCH_TIMEOUT_MS = 60_000;

test.describe('a first run is guided to its first task', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['projects', 'directories'],
    auth: 'no-login',
  });

  test('[web-261] the guide takes a fresh account from no machine to a first task that ran', async ({
    page,
  }) => {
    const board = harness.board;
    const account = await seedAccount(board);
    const tmp = machineTmp(board.tmp, MACHINE);
    const folder = tmp.path('guide-work');
    mkdirSync(folder, { recursive: true });
    const dispatch = () =>
      runCli(['internal', 'dispatch'], { board: { tmp }, timeoutMs: DISPATCH_TIMEOUT_MS });

    await page.goto(account.url);
    await unlockIfAsked(page, account.key.passphrase);

    await expect(page.getByRole('heading', { name: 'Set up Rumo' })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    const steps = page.getByRole('list').filter({ hasText: 'Encryption is set up and unlocked.' });
    await expect(steps).toContainText('Name the computer that will run them');

    await page.getByLabel('Name', { exact: true }).fill(MACHINE);
    const passphrase = page.getByLabel('Passphrase');
    if (await passphrase.isVisible()) await passphrase.fill(account.key.passphrase);
    await page.getByRole('button', { name: 'Add machine', exact: true }).click();

    await expect(steps).toContainText(TOKEN_TEXT, { timeout: UI_TIMEOUT_MS });
    await expect(steps).toContainText('Connect worker…');
    const shown = await steps.innerText();
    const token = TOKEN_TEXT.exec(shown)?.[0] ?? '';
    const dataKey = DATA_KEY_TEXT.exec(shown)?.[0] ?? '';
    expect(dataKey).toBe(account.key.dataKey);

    const enrolled = await runCli(
      initArgs(account.url, {
        name: MACHINE,
        token,
        tokenFile: writeSecretFile(tmp.path('secrets', 'token'), token),
        dataKeyFile: writeSecretFile(tmp.path('secrets', 'data-key'), dataKey),
      }),
      { board: { tmp } },
    );
    expect(enrolled.code, `${enrolled.stdout}${enrolled.stderr}`).toBe(0);
    await setGrant(account.user, MACHINE, true);

    await expect(steps).toContainText(`${MACHINE} is online.`, { timeout: UI_TIMEOUT_MS });
    await expect(page.getByText(`Waiting for a folder from ${MACHINE}…`)).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    const declared = await runCli(['dirs', 'add', folder], { board: { tmp } });
    expect(declared.code, `${declared.stdout}${declared.stderr}`).toBe(0);

    await expect(page.getByLabel('Project name')).toBeFocused({ timeout: UI_TIMEOUT_MS });
    await page.getByLabel('Project name').fill('Guide project');
    await expect(page.getByLabel('Folder')).toHaveValue(/.+/);
    await page.getByRole('button', { name: 'Add project' }).click();
    await expect(steps).toContainText(`Guide project · ${folder} on ${MACHINE}`, {
      timeout: UI_TIMEOUT_MS,
    });

    const prompt = page.getByLabel('Prompt');
    await expect(prompt).toHaveValue(/^Say hi/);
    await page.getByRole('button', { name: 'Create task' }).click();

    await eventually(
      async () => {
        await dispatch();
        const { tasks } = await account.user.ok('client.tasks.list', {});
        return tasks[0];
      },
      (task) => task?.status === 'needs-me',
      { label: 'the CLI running the first task to Needs me', timeoutMs: 90_000 },
    );

    await expect(page.getByRole('heading', { name: 'Rumo is ready' })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    await expect(page.getByRole('button', { name: 'Go to board' })).toBeVisible();
  });
});

test.describe('New task without a machine points to the guide', () => {
  const harness = useBoard({
    parts: ['api', 'web'],
    features: ['projects', 'directories'],
    auth: 'no-login',
  });

  test('[web-262] Create task stays disabled and "Add a machine" opens the guide', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    await page.goto(account.url);
    await unlockIfAsked(page, account.key.passphrase);

    await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
    const dialog = newTaskDialog(page);
    await dialog.getByLabel(BOARD_NAMES.prompt).fill(uniqueTitle('no machine'));
    await expect(dialog.getByText('No machine is connected yet.')).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    await expect(dialog.getByRole('button', { name: BOARD_NAMES.create })).toBeDisabled();

    await dialog.getByRole('link', { name: 'Add a machine' }).click();
    await expect(page).toHaveURL(/\/setup$/);
    await expect(page.getByRole('heading', { name: 'Set up Rumo' })).toBeVisible();
  });
});
