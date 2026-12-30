import { writeFileSync } from 'node:fs';

import { bindings } from '@rumo/sealing';
import { expect, test, type Page } from '@playwright/test';

import { useBoard } from '../src/harness/playwright.js';
import { UI_TIMEOUT_MS, cardIn, column } from '../src/steps/board.js';
import {
  COLOUR_QUESTION,
  NAMES,
  SCOPE_QUESTION,
  askPrompt,
  detailPill,
  expectStdinContaining,
  newTask,
  openBoard,
  openTask,
  panelAction,
  panelButton,
  questionForm,
  releaseTask,
  replyBox,
  stubStdin,
  submitShortcut,
  taskOf,
  thread,
  unlockIfAsked,
  useWorld,
  waitForRunStart,
  waitForStatus,
  type TaskWorld,
} from '../src/steps/task-page.js';

const OTHER_ANSWER = 'Only the intro paragraph';
const ANSWER_NOTE = 'Keep the wording short';
const FAILURE = 'The agent stopped with an error on task-page: boom.';
const OWNER_COMMENT = 'I will look at this tonight';

async function askingTask(w: TaskWorld, marker: string, questions: readonly unknown[]) {
  const task = await newTask(w, {
    prompt: `${askPrompt(questions)}\n${marker}`,
    title: marker,
  });
  await expect
    .poll(async () => (await taskOf(w, task.id)).openQuestion, { timeout: 60_000 })
    .toBe(true);
  return task;
}

async function expectQuestionClosed(w: TaskWorld, id: string): Promise<void> {
  await expect
    .poll(async () => (await taskOf(w, id)).openQuestion, { timeout: 60_000 })
    .toBe(false);
}

async function claimedTask(w: TaskWorld, marker: string) {
  const task = await newTask(w, { prompt: marker, title: marker });
  await w.machine.ok('machine.claim-task', { id: task.id, machine: w.machine.name });
  return task;
}

async function failRun(w: TaskWorld, id: string): Promise<void> {
  const bind = (field: 'note.body' | 'note.preview') =>
    bindings.note({ field, taskId: id, author: 'system', kind: 'event' });
  await w.machine.ok('machine.fail', {
    id,
    body: await w.key.seal(bind('note.body'), FAILURE),
    preview: await w.key.seal(bind('note.preview'), FAILURE),
  });
}

async function askByCli(w: TaskWorld, id: string): Promise<void> {
  const file = w.machine.tmp.path(`ask-${id}.json`);
  writeFileSync(file, JSON.stringify({ questions: [COLOUR_QUESTION] }));
  const asked = await w.machine.cli(['ask', id, '--file', file]);
  expect(asked.code, asked.stderr).toBe(0);
}

// The page offers no Comment while a question it can read is open, so the note goes through the client API.
async function commentThroughApi(w: TaskWorld, id: string, text: string): Promise<void> {
  const bind = (field: 'note.body' | 'note.preview') =>
    bindings.note({ field, taskId: id, author: 'user', kind: 'comment' });
  await w.user.ok('client.tasks.reply', {
    id,
    message: {
      body: await w.key.seal(bind('note.body'), text),
      preview: await w.key.seal(bind('note.preview'), text),
    },
    resume: false,
  });
}

function needsMeCard(page: Page, title: string) {
  const card = cardIn(page, 'needs-me', title);
  return { card, link: card.getByRole('link', { name: title }) };
}

function todoCards(page: Page) {
  return column(page, 'todo').getByRole('article');
}

test.describe('questions with a running worker', () => {
  test.describe.configure({ timeout: 180_000 });
  const harness = useBoard({ parts: ['api', 'web', 'cli'], features: [], auth: 'no-login' });
  const world = useWorld(harness, { listener: true });

  test('[api-069] the user answers a question by picking an option and typing an Other text', async ({
    page,
  }) => {
    const w = await world.get();
    const task = await askingTask(w, 'answer-marker-1', [COLOUR_QUESTION, SCOPE_QUESTION]);
    const seen = stubStdin(w.stubLog).length;
    await openTask(page, w, task);
    const form = questionForm(page);
    await form
      .getByRole('group', { name: COLOUR_QUESTION.question })
      .getByRole('radio', { name: /Red/ })
      .check();
    await form
      .getByRole('group', { name: SCOPE_QUESTION.question })
      .getByRole('textbox', { name: NAMES.questionOther })
      .fill(OTHER_ANSWER);
    await replyBox(page).fill(ANSWER_NOTE);
    await panelButton(page, NAMES.submitAnswer).click();

    await expectQuestionClosed(w, task.id);
    await expectStdinContaining(w, 'Red', seen);
    await expectStdinContaining(w, OTHER_ANSWER, seen);
    await expectStdinContaining(w, ANSWER_NOTE, seen);
  });

  test('[web-527] an answer of text alone reaches the agent', async ({ page }) => {
    const w = await world.get();
    const task = await askingTask(w, 'text-only-marker-10', [COLOUR_QUESTION]);
    const seen = stubStdin(w.stubLog).length;
    await openTask(page, w, task);
    await questionForm(page).getByRole('radio', { name: /Blue/ }).click();

    await replyBox(page).fill(OTHER_ANSWER);
    await panelButton(page, NAMES.submitAnswer).click();

    await expectQuestionClosed(w, task.id);
    await expectStdinContaining(w, OTHER_ANSWER, seen);
    await expectStdinContaining(w, '(none)', seen);
  });

  test('[web-600] a question is answered from its row in the List and the agent reads it', async ({
    page,
  }) => {
    const w = await world.get();
    const task = await askingTask(w, 'answer-in-list-marker-8', [COLOUR_QUESTION]);
    const seen = stubStdin(w.stubLog).length;
    await openBoard(page, w);
    await page.goto(new URL('/list?status=needs-me', w.board.url).href);
    await unlockIfAsked(page, w.key.passphrase);
    const row = page.getByRole('listitem', { name: task.title });
    await row.getByRole('button', { name: 'Answer', exact: true }).click();
    const panel = page.getByRole('region', { name: `Answer ${task.title}` });

    await panel.getByRole('radio', { name: /Blue/ }).check();
    await panel.getByRole('button', { name: NAMES.submitAnswer }).click();

    await expect(row).toHaveCount(0);
    await expectQuestionClosed(w, task.id);
    await expectStdinContaining(w, 'Blue', seen);
  });

  test('[api-069] the user dismisses a question and the run carries on', async ({ page }) => {
    const w = await world.get();
    const task = await askingTask(w, 'dismiss-marker-2', [COLOUR_QUESTION]);
    await openTask(page, w, task);
    await panelButton(page, NAMES.dismissQuestion).click();

    await expectQuestionClosed(w, task.id);
    await waitForStatus(w, task.id, 'needs-me');
  });

  test('[api-069] the user sends a message to a running agent', async ({ page }) => {
    const w = await world.get();
    const marker = 'running-message-marker-3';
    const task = await newTask(w, { prompt: `#stub: sleep 90\n${marker}`, title: marker });
    await waitForStatus(w, task.id, 'running');
    await waitForRunStart(w, marker);
    try {
      await openTask(page, w, task);
      await replyBox(page).fill('please also check the footer');
      await panelButton(page, NAMES.send).click();
      await expectStdinContaining(w, 'please also check the footer');
    } finally {
      await releaseTask(w, task.id);
    }
  });

  test('[web-055] an open question shows a form with the recommended option preselected', async ({
    page,
  }) => {
    const w = await world.get();
    const task = await askingTask(w, 'recommended-marker-4', [COLOUR_QUESTION]);
    try {
      await openTask(page, w, task);
      const form = questionForm(page);
      await expect(form).toBeVisible();
      await expect(form.getByRole('radio', { name: /Blue/ })).toBeChecked();
      await expect(form.getByRole('radio', { name: /Red/ })).not.toBeChecked();
      await expect(form.getByRole('radio', { name: /Green/ })).not.toBeChecked();
    } finally {
      await releaseTask(w, task.id);
    }
  });

  test('[web-048] Submit answer is in view on load with a two-question form, and the thread does not repeat the question', async ({
    page,
  }) => {
    const w = await world.get();
    const task = await askingTask(w, 'in-view-marker-9', [COLOUR_QUESTION, SCOPE_QUESTION]);
    try {
      await page.setViewportSize({ width: 1280, height: 720 });
      await openTask(page, w, task);
      const form = questionForm(page);
      await expect(form).toBeVisible();
      await expect(panelButton(page, NAMES.submitAnswer)).toBeInViewport({ ratio: 1 });
      await expect(thread(page).getByRole('listitem')).toHaveCount(0);
    } finally {
      await releaseTask(w, task.id);
    }
  });

  test('[web-055] number keys pick the option at that position', async ({ page }) => {
    const w = await world.get();
    const task = await askingTask(w, 'number-keys-marker-5', [COLOUR_QUESTION]);
    try {
      await openTask(page, w, task);
      const form = questionForm(page);
      await form.getByRole('radio', { name: /Blue/ }).focus();
      await page.keyboard.press('1');
      await expect(form.getByRole('radio', { name: /Red/ })).toBeChecked();
      await page.keyboard.press('3');
      await expect(form.getByRole('radio', { name: /Green/ })).toBeChecked();
      await expect(form.getByRole('radio', { name: /Red/ })).not.toBeChecked();
    } finally {
      await releaseTask(w, task.id);
    }
  });

  test('[web-055] mod+Enter submits the answer', async ({ page }) => {
    const w = await world.get();
    const task = await askingTask(w, 'submit-shortcut-marker-6', [COLOUR_QUESTION]);
    const seen = stubStdin(w.stubLog).length;
    await openTask(page, w, task);
    const form = questionForm(page);
    await form.getByRole('radio', { name: /Blue/ }).focus();
    await page.keyboard.press('1');
    await page.keyboard.press(await submitShortcut(page));

    await expectQuestionClosed(w, task.id);
    await expectStdinContaining(w, 'Red', seen);
  });
});

test.describe('reply with resume without a worker', () => {
  test.describe.configure({ timeout: 120_000 });
  const harness = useBoard({ parts: ['api', 'web', 'cli'], features: [], auth: 'no-login' });
  const world = useWorld(harness, { listener: false });

  test('[api-069] a reply with resume puts the task at the top of Todo', async ({ page }) => {
    const w = await world.get();
    const first = await newTask(w, { prompt: 'todo one', title: 'Todo one' });
    const target = await newTask(w, {
      prompt: 'reply target',
      title: 'Reply target',
      status: 'needs-me',
    });
    const second = await newTask(w, { prompt: 'todo two', title: 'Todo two' });
    await openTask(page, w, target);
    await replyBox(page).fill('carry on with the second part');
    await panelButton(page, NAMES.sendAndContinue).click();
    await waitForStatus(w, target.id, 'todo');

    await openBoard(page, w);
    await expect(todoCards(page).first()).toContainText(target.title);
    await expect(todoCards(page).filter({ hasText: first.title })).toHaveCount(1);
    await expect(todoCards(page).filter({ hasText: second.title })).toHaveCount(1);
  });
});

test.describe('the reason of a card in Needs me', () => {
  test.describe.configure({ timeout: 120_000 });
  const harness = useBoard({ parts: ['api', 'web', 'cli'], features: [], auth: 'no-login' });
  const world = useWorld(harness, { listener: false });

  test('[web-490] a card still says the failure after the owner comments and changes the priority', async ({
    page,
  }) => {
    const w = await world.get();
    const task = await claimedTask(w, 'failed-then-commented-marker-11');
    await failRun(w, task.id);
    await openTask(page, w, task);
    await replyBox(page).fill(OWNER_COMMENT);
    await panelAction(page, NAMES.comment);
    await expect(thread(page).getByText(OWNER_COMMENT)).toBeVisible();
    await detailPill(page, 'Priority').click();
    await page.getByRole('option', { name: /^high$/i }).click();
    await expect.poll(async () => (await taskOf(w, task.id)).priority).toBe('high');

    await openBoard(page, w);

    const { card, link } = needsMeCard(page, task.title);
    await expect(card).toContainText('High', { timeout: UI_TIMEOUT_MS });
    await expect(card).toContainText(FAILURE);
    await expect(card).not.toContainText(OWNER_COMMENT);
    await expect(link).toHaveAccessibleDescription(`Run failed: ${FAILURE}`);
  });

  test('[web-490] a card waits for the answer to a question of the CLI, before and after a comment', async ({
    page,
  }) => {
    const w = await world.get();
    const task = await claimedTask(w, 'asked-then-commented-marker-12');
    await askByCli(w, task.id);
    await openBoard(page, w);
    const { card, link } = needsMeCard(page, task.title);
    await expect(card).toContainText('Waits for your answer', { timeout: UI_TIMEOUT_MS });
    await expect(link).toHaveAccessibleDescription('Question: Waits for your answer.');

    await commentThroughApi(w, task.id, OWNER_COMMENT);
    await page.reload();
    await unlockIfAsked(page, w.key.passphrase);

    await expect(card).toContainText('Waits for your answer', { timeout: UI_TIMEOUT_MS });
    await expect(card).not.toContainText(OWNER_COMMENT);
    await expect(link).toHaveAccessibleDescription('Question: Waits for your answer.');
  });
});
