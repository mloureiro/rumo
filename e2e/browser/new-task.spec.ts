import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { bindings } from '@rumo/sealing';

import { useBoard } from '../src/harness/playwright.js';
import {
  BOARD_NAMES,
  RUN_TIMEOUT_MS,
  UI_TIMEOUT_MS,
  boardLink,
  card,
  createTitled,
  draftEntries,
  goToTask,
  hideAndShowTab,
  openBoard,
  passphraseField,
  reopenBoard,
  seedAccount,
  signedInAccount,
  startWorker,
  uniqueTitle,
  useLoginBoard,
  valuesOf,
  waitForStatus,
  type Account,
  type Worker,
} from '../src/steps/board.js';
import {
  NEW_TASK_FIELDS,
  newTaskDialog,
  openMoreOptions,
  pickAnyMachine,
  pickPriority,
  pickRunsOn,
  setAutoDone,
} from '../src/steps/new-task-dialog.js';
import { chooseAccountItem } from '../src/steps/account-menu.js';
import { SETTINGS_PAGES, openSettings } from '../src/steps/scenario.js';
import { argvOf, readStubLog } from '../src/steps/worker.js';
import {
  NAMES as TASK_PAGE,
  detailPill,
  panelButton,
  questionForm,
  replyBox,
} from '../src/steps/task-page.js';

async function chooseProject(page: Page, name: string): Promise<void> {
  await newTaskDialog(page)
    .getByRole('button', { name: /^project:/i })
    .click();
  await page.getByRole('menuitem', { name }).click();
}

async function typeLabel(page: Page, label: string): Promise<void> {
  const field = newTaskDialog(page).getByRole('combobox', { name: NEW_TASK_FIELDS.labels });
  await field.fill(label);
  await page.keyboard.press('Enter');
}

async function chooseOrType(page: Page, name: RegExp, value: string): Promise<string> {
  const dialog = newTaskDialog(page);
  const picker = dialog.getByRole('combobox', { name });
  if (await picker.isVisible()) {
    await picker.click();
    const option = page
      .getByRole('option')
      .filter({ hasNotText: /^default/i })
      .first();
    const chosen = ((await option.textContent()) ?? '').trim();
    await option.click();
    return chosen;
  }
  await dialog.getByRole('textbox', { name }).fill(value);
  return value;
}

async function openNewTask(page: Page): Promise<Locator> {
  const prompt = page.getByLabel(BOARD_NAMES.prompt);
  if (!(await prompt.isVisible())) {
    await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
  }
  await expect(prompt).toBeVisible({ timeout: UI_TIMEOUT_MS });
  return prompt;
}

async function closeNewTask(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: BOARD_NAMES.newTask });
  if (!(await dialog.isVisible())) return;
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden({ timeout: UI_TIMEOUT_MS });
}

async function createProject(account: Account, name: string): Promise<string> {
  const id = randomUUID();
  await account.user.ok('client.projects.create', {
    id,
    name: await account.key.seal(bindings.projectName(id), name),
    icon: null,
  });
  return id;
}

test.describe('new task form', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['projects', 'directories'],
    auth: 'no-login',
  });

  test('[web-061] [web-084] [web-111] [web-112] the form takes prompt, project, icon, Runs on, title, labels, priority, model, effort, lane, agent and auto-done and the task is pinned to the chosen directory', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    const worker = await startWorker(harness.board, account, { listen: false, grant: false });
    const projectName = uniqueTitle('project');
    const projectId = await createProject(account, projectName);
    const projectDirectory = worker.machine.tmp.path('project-work');
    mkdirSync(projectDirectory, { recursive: true });
    for (const args of [
      ['projects', 'default', projectId],
      ['dirs', 'add', projectDirectory],
    ]) {
      const done = await worker.machine.cli(args);
      if (done.code !== 0) throw new Error(`rumo ${args.join(' ')} exited ${done.code}`);
    }
    const title = uniqueTitle('full form');
    const values = {
      prompt: `${title} prompt body`,
      label: 'e2e-label',
      lane: 'e2e-lane',
      agent: 'e2e-agent',
      icon: '🚀',
    };

    try {
      await openBoard(page, account);
      await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
      const dialog = newTaskDialog(page);
      await dialog.getByLabel(BOARD_NAMES.prompt).fill(values.prompt);
      await dialog.getByLabel(BOARD_NAMES.title).fill(title);
      await chooseProject(page, projectName);
      await dialog.getByRole('button', { name: /^add a task icon$/i }).click();
      await page.getByRole('button', { name: values.icon }).first().click();
      await pickRunsOn(page, worker.machine.name, projectDirectory);
      await pickPriority(page, 'High');
      await openMoreOptions(page);
      await typeLabel(page, values.label);
      await dialog.getByLabel('Model', { exact: true }).selectOption({ label: 'Opus' });
      await dialog.getByLabel('Effort', { exact: true }).selectOption('high');
      const lane = await chooseOrType(page, NEW_TASK_FIELDS.lane, values.lane);
      const agent = await chooseOrType(page, NEW_TASK_FIELDS.agent, values.agent);
      await setAutoDone(page);
      await dialog.getByRole('button', { name: BOARD_NAMES.create }).click();

      await expect(card(page, title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
      const listed = await account.user.ok('client.tasks.list', { project: projectId });
      const created = listed.tasks[0];
      expect(created).toBeDefined();
      const task = created as (typeof listed.tasks)[number];
      expect(task).toMatchObject({
        priority: 'high',
        model: 'opus',
        effort: 'high',
        requestedLane: lane,
        autoDone: true,
        projectId,
        machine: worker.machine.name,
      });
      expect(task.directoryId).not.toBeNull();
      expect(await account.key.open(bindings.title({ task: task.id }), task.title)).toBe(title);
      expect(
        await account.key.open(bindings.labels({ task: task.id }), task.labels as string),
      ).toContain(values.label);
      expect(await account.key.open(bindings.icon({ task: task.id }), task.icon as string)).toBe(
        values.icon,
      );
      expect(await account.key.open(bindings.agent({ task: task.id }), task.agent as string)).toBe(
        agent,
      );

      await card(page, title).getByRole('link', { name: title }).click();
      for (const shown of [title, projectName, values.prompt, values.label, values.icon]) {
        await expect(page.getByText(shown).first()).toBeVisible({ timeout: UI_TIMEOUT_MS });
      }
      await expect(detailPill(page, 'Lane')).toHaveAccessibleName(`Lane: ${lane}`, {
        timeout: UI_TIMEOUT_MS,
      });

      const shown = await worker.machine.cli(['show', task.id, '--json']);
      expect(shown.code).toBe(0);
      const json: unknown = JSON.parse(shown.stdout);
      expect(valuesOf(json, 'priority')).toContain('high');
      expect(valuesOf(json, 'model')).toContain('opus');
      expect(valuesOf(json, 'effort')).toContain('high');
      expect(valuesOf(json, 'autoDone')).toContain(true);
      expect([projectId, projectName].some((project) => shown.stdout.includes(project))).toBe(true);
      expect(
        [task.directoryId as string, projectDirectory].some((directory) =>
          shown.stdout.includes(directory),
        ),
      ).toBe(true);
      for (const text of [title, values.prompt, values.label, lane, agent, values.icon]) {
        expect(shown.stdout).toContain(text);
      }
    } finally {
      await worker.stop();
    }
  });
});

test.describe('new task Runs on', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['directories'],
    auth: 'no-login',
  });
  let worker: Worker | null = null;

  test.beforeEach(async () => {
    const account = await seedAccount(harness.board);
    worker = await startWorker(harness.board, account);
  });

  test.afterEach(async () => {
    await worker?.stop();
    worker = null;
  });

  async function createFromDialog(
    page: Page,
    account: Account,
    title: string,
    runsOn: (page: Page) => Promise<void>,
  ): Promise<string> {
    await openBoard(page, account);
    await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
    const dialog = newTaskDialog(page);
    await dialog.getByLabel(BOARD_NAMES.prompt).fill(`${title}\n#stub: done`);
    await dialog.getByLabel(BOARD_NAMES.title).fill(title);
    await runsOn(page);
    await dialog.getByRole('button', { name: BOARD_NAMES.create }).click();
    await expect(card(page, title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    const listed = await account.user.ok('client.tasks.list', {});
    const found = [];
    for (const task of listed.tasks) {
      if ((await account.key.open(bindings.title({ task: task.id }), task.title)) === title) {
        found.push(task);
      }
    }
    expect(found).toHaveLength(1);
    return (found[0] as (typeof found)[number]).id;
  }

  test('[web-084] [web-111] a task pinned through Runs on carries the machine and directory and is claimed by that worker', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS + 60_000);
    const account = await seedAccount(harness.board);
    const pinned = worker as Worker;
    const title = uniqueTitle('pinned');

    const id = await createFromDialog(page, account, title, (current) =>
      pickRunsOn(current, pinned.machine.name, pinned.directory),
    );

    await waitForStatus(account, id, 'needs-me');
    const task = (await account.user.ok('client.tasks.get', { id })).task;
    expect(task.machine).toBe(pinned.machine.name);
    expect(task.directoryId).not.toBeNull();
  });

  test('[web-084] [web-111] a task created with Any machine is not pinned and a worker still claims it', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS + 60_000);
    const account = await seedAccount(harness.board);
    const title = uniqueTitle('any machine');
    const created = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && request.url().endsWith('/api/client/tasks/create'),
    );

    const id = await createFromDialog(page, account, title, async (current) => {
      await pickRunsOn(current, (worker as Worker).machine.name, (worker as Worker).directory);
      await pickAnyMachine(current);
    });

    expect((await created).postDataJSON()).not.toHaveProperty('place');
    await waitForStatus(account, id, 'needs-me');
    const task = (await account.user.ok('client.tasks.get', { id })).task;
    expect(task.machine).toBe((worker as Worker).machine.name);
    expect(task.directoryId).not.toBeNull();
  });
});

test.describe('task defaults', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['run-defaults', 'directories'],
    auth: 'no-login',
  });

  test('[web-757] the account default model set in Settings reaches claude for a task created with Model left at Default', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS + 60_000);
    const account = await seedAccount(harness.board);
    const worker = await startWorker(harness.board, account);
    const title = uniqueTitle('account default');

    try {
      await openBoard(page, account);
      await openSettings(page, SETTINGS_PAGES.taskDefaults);
      await page.getByRole('combobox', { name: /^model:/i }).click();
      await page.getByRole('option', { name: 'Opus', exact: true }).click();
      await expect
        .poll(async () => (await account.user.ok('client.run-defaults.get', {})).account.model, {
          timeout: UI_TIMEOUT_MS,
        })
        .toBe('opus');

      await boardLink(page).click();
      await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
      const dialog = newTaskDialog(page);
      await dialog.getByLabel(BOARD_NAMES.prompt).fill(`${title}\n#stub: done`);
      await dialog.getByLabel(BOARD_NAMES.title).fill(title);
      await dialog.getByRole('button', { name: BOARD_NAMES.create }).click();
      await expect(card(page, title)).toBeVisible({ timeout: UI_TIMEOUT_MS });

      const [task] = (await account.user.ok('client.tasks.list', {})).tasks;
      expect(task?.model).toBe('opus');
      await waitForStatus(account, task?.id ?? '', 'needs-me');

      const log = readStubLog(worker.logFile);
      const run = log.find((entry) => entry.kind === 'stdin' && String(entry.text).includes(title));
      const started = log.find((entry) => entry.kind === 'start' && entry.pid === run?.pid);
      const argv = started === undefined ? [] : argvOf(started);
      const flag = argv.indexOf('--model');
      expect(argv.slice(flag, flag + 2)).toEqual(['--model', 'opus']);
    } finally {
      await worker.stop();
    }
  });
});

test.describe('a create whose answer was lost', () => {
  const harness = useBoard({ parts: ['api', 'web', 'cli'], features: [], auth: 'no-login' });

  test('[web-679] a second Create task after a lost answer leaves one task and one card', async ({
    page,
  }) => {
    const account = await seedAccount(harness.board);
    await startWorker(harness.board, account, { listen: false });
    const title = uniqueTitle('lost answer');
    await openBoard(page, account);
    await page.getByRole('button', { name: BOARD_NAMES.newTask }).first().click();
    const dialog = newTaskDialog(page);
    await dialog.getByLabel(BOARD_NAMES.prompt).fill(`${title} prompt body`);
    await dialog.getByLabel(BOARD_NAMES.title).fill(title);

    let serverStatus = 0;
    await page.route(
      '**/api/client/tasks/create',
      async (route) => {
        serverStatus = (await route.fetch()).status();
        await route.abort();
      },
      { times: 1 },
    );
    await dialog.getByRole('button', { name: BOARD_NAMES.create }).click();
    await expect(
      dialog.getByText('The task may have been created. Trying again will not make a second one.'),
    ).toBeVisible({ timeout: UI_TIMEOUT_MS });
    expect(serverStatus).toBe(200);

    await dialog.getByRole('button', { name: BOARD_NAMES.create }).click();
    await expect(dialog).toBeHidden({ timeout: UI_TIMEOUT_MS });

    const listed = await account.user.ok('client.tasks.list', {});
    const titles = await Promise.all(
      listed.tasks.map((task) => account.key.open(bindings.title({ task: task.id }), task.title)),
    );
    expect(titles.filter((other) => other === title)).toHaveLength(1);
    await expect(page.getByRole('article').filter({ hasText: title })).toHaveCount(1, {
      timeout: UI_TIMEOUT_MS,
    });
  });
});

interface Editor {
  readonly name: string;
  open(page: Page): Promise<Locator>;
  submit(page: Page): Promise<void>;
  afterSend?(page: Page): Promise<void>;
}

const QUESTIONS = JSON.stringify({
  questions: [
    {
      header: 'Pick',
      question: 'Which one?',
      multiSelect: false,
      options: [
        { label: 'First', description: 'the first' },
        { label: 'Second', description: 'the second' },
      ],
    },
  ],
});

async function editors(account: Account): Promise<Editor[]> {
  const replyTitle = uniqueTitle('reply target');
  const askTitle = uniqueTitle('question target');
  const replyId = await createTitled(account, replyTitle, {
    prompt: `${replyTitle}\n#stub: done`,
    status: 'todo',
  });
  const askId = await createTitled(account, askTitle, {
    prompt: `${askTitle}\n#stub: ask ${QUESTIONS}`,
    status: 'todo',
  });
  await waitForStatus(account, replyId, 'needs-me');
  await waitForStatus(account, askId, 'needs-me');
  return [
    {
      name: 'new-task prompt',
      open: openNewTask,
      submit: async (page) => {
        const title = page.getByLabel(BOARD_NAMES.title);
        if ((await title.inputValue()) === '') await title.fill(uniqueTitle('drafted'));
        await page.getByRole('button', { name: BOARD_NAMES.create }).click();
      },
    },
    {
      name: 'reply box',
      open: async (page) => {
        await closeNewTask(page);
        await goToTask(page, replyTitle);
        return replyBox(page);
      },
      submit: async (page) => {
        await panelButton(page, TASK_PAGE.sendAndContinue).click();
      },
    },
    {
      name: 'question other field',
      open: async (page) => {
        await closeNewTask(page);
        await goToTask(page, askTitle);
        const other = questionForm(page).getByRole('textbox', {
          name: TASK_PAGE.questionOther,
          exact: true,
        });
        if (!(await other.isVisible())) {
          await questionForm(page)
            .getByRole('radio', { name: TASK_PAGE.questionOther, exact: true })
            .check();
        }
        return other;
      },
      submit: async (page) => {
        await panelButton(page, TASK_PAGE.submitAnswer).click();
      },
      afterSend: async (page) => {
        await goToTask(page, askTitle);
        await expect(questionForm(page)).toHaveCount(0, { timeout: UI_TIMEOUT_MS });
      },
    },
  ];
}

async function leaveAndReturn(page: Page): Promise<void> {
  await closeNewTask(page);
  await page.getByRole('link', { name: BOARD_NAMES.settingsLink }).click();
  await boardLink(page).click();
}

async function reopenClosed(page: Page, account: Account): Promise<void> {
  await closeNewTask(page);
  await reopenBoard(page, account);
}

async function assertEmptyEverywhere(page: Page, text: string): Promise<void> {
  expect(await draftEntries(page, text)).toEqual([]);
}

test.describe('drafts', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['machine-grant'],
    auth: 'no-login',
  });
  let worker: Worker | null = null;

  test.beforeEach(async () => {
    const account = await seedAccount(harness.board);
    worker = await startWorker(harness.board, account);
  });

  test.afterEach(async () => {
    await worker?.stop();
    worker = null;
  });

  test('[web-064] unsent text in the new-task prompt, the reply box and a question Other field survives navigation, a reload and a tab switch', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS + 120_000);
    const account = await seedAccount(harness.board);
    const all = await editors(account);
    await openBoard(page, account);

    for (const editor of all) {
      const text = `unsent ${editor.name} ${uniqueTitle('text')}`;
      const field = await editor.open(page);
      await field.fill(text);

      await leaveAndReturn(page);
      await expect(await editor.open(page)).toHaveValue(text, { timeout: UI_TIMEOUT_MS });

      await reopenClosed(page, account);
      await expect(await editor.open(page)).toHaveValue(text, { timeout: UI_TIMEOUT_MS });

      await hideAndShowTab(page);
      await expect(await editor.open(page)).toHaveValue(text);
    }
  });

  test('[web-064] a draft is keyed by user and key id and a second server editor is empty', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS + 120_000);
    const account = await seedAccount(harness.board);
    const text = `keyed draft ${uniqueTitle('text')}`;
    await openBoard(page, account);
    await (await openNewTask(page)).fill(text);

    const entries = await draftEntries(page, text);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.key).toMatch(/^ab:[^:]+:/);
      expect(entry.key).toContain(account.key.keyId);
      expect(
        [account.user.username, encodeURIComponent(account.user.username), account.user.owner].some(
          (user) => entry.key.includes(user),
        ),
      ).toBe(true);
    }

    const otherText = `other server draft ${uniqueTitle('text')}`;
    await page.evaluate(
      ({ own, value }) => {
        for (const entry of own) {
          const area = window[entry.store];
          area.removeItem(entry.key);
          area.setItem(entry.key.replace(/^ab:[^:]+:/, 'ab:e2e-server-b:'), value);
        }
      },
      { own: entries, value: otherText },
    );
    await reopenClosed(page, account);
    await expect(await openNewTask(page)).toHaveValue('');
  });

  test('[web-064] drafts clear on send', async ({ page }) => {
    test.setTimeout(RUN_TIMEOUT_MS + 180_000);
    const account = await seedAccount(harness.board);
    const all = await editors(account);
    await openBoard(page, account);

    for (const editor of all) {
      const text = `sent ${editor.name} ${uniqueTitle('text')}`;
      const field = await editor.open(page);
      await field.fill(text);
      expect((await draftEntries(page, text)).length).toBeGreaterThan(0);

      await editor.submit(page);

      await expect.poll(() => draftEntries(page, text), { timeout: UI_TIMEOUT_MS }).toEqual([]);
      await boardLink(page).click();
      if (editor.afterSend === undefined) {
        await expect(await editor.open(page)).toHaveValue('', { timeout: UI_TIMEOUT_MS });
      } else {
        await editor.afterSend(page);
      }
    }
  });

  test('[web-064] drafts clear on lock', async ({ page }) => {
    test.setTimeout(RUN_TIMEOUT_MS + 120_000);
    const account = await seedAccount(harness.board);
    const all = await editors(account);
    await openBoard(page, account);

    for (const editor of all) {
      const text = `locked ${editor.name} ${uniqueTitle('text')}`;
      await (await editor.open(page)).fill(text);
      expect((await draftEntries(page, text)).length).toBeGreaterThan(0);

      await closeNewTask(page);
      await chooseAccountItem(page, BOARD_NAMES.lock);
      await expect(passphraseField(page)).toBeVisible({ timeout: UI_TIMEOUT_MS });
      await assertEmptyEverywhere(page, text);

      await page.getByLabel(/passphrase/i).fill(account.key.passphrase);
      await page.getByRole('button', { name: /^unlock$/i }).click();
      await expect(boardLink(page)).toBeVisible({ timeout: UI_TIMEOUT_MS });
      await expect(await editor.open(page)).toHaveValue('', { timeout: UI_TIMEOUT_MS });
    }
  });
});

test.describe('drafts after sign-out', () => {
  const login = useLoginBoard(['api', 'web'], []);

  test('[web-064] drafts clear on sign-out', async ({ page, context }) => {
    const board = login.board();
    const account = await signedInAccount(board);
    const cookie = account.user.sessionCookie();
    expect(cookie).not.toBeNull();
    await context.addCookies([cookie as NonNullable<typeof cookie>]);
    const text = `signed out ${uniqueTitle('text')}`;
    await openBoard(page, account);
    await (await openNewTask(page)).fill(text);
    expect((await draftEntries(page, text)).length).toBeGreaterThan(0);

    await closeNewTask(page);
    await chooseAccountItem(page, BOARD_NAMES.signOut);

    await expect(boardLink(page)).toHaveCount(0, { timeout: UI_TIMEOUT_MS });
    await assertEmptyEverywhere(page, text);
  });
});
