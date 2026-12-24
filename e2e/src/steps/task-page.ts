import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { TaskStatus } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { expect, type Locator, type Page } from '@playwright/test';

import { UNLOCK_NAMES } from '../fixtures/browser.js';
import { unlockedShell } from './account-menu.js';
import { DEFAULT_PASSPHRASE, unlockedKey, type UnlockedKey } from '../fixtures/keys.js';
import { enrolledMachine, shutdownWorkers, type EnrolledMachine } from '../fixtures/machines.js';
import { createTask, type CreatedTask, type TaskInput } from '../fixtures/tasks.js';
import { noLoginUser, type BoardUser } from '../fixtures/users.js';
import type { Board } from '../harness/board.js';
import type { RunningCli } from '../harness/cli.js';
import type { PlaywrightBoardHandle } from '../harness/playwright.js';
import { killStubTree } from '../harness/run.js';

export const NAMES = {
  boardLink: /^board\b/i,
  actionPanel: 'Task actions',
  reply: 'Reply',
  thread: 'Thread',
  statusBadge: 'Task status',
  send: 'Send',
  stopAndSend: 'Stop & send',
  stop: 'Stop',
  comment: 'Comment',
  takeBack: 'Take back',
  sendAndContinue: 'Send & continue',
  reopenAndSend: 'Reopen & send',
  markDone: 'Mark done',
  rerunFresh: 'Re-run fresh',
  moveToBacklog: 'Move to Backlog',
  close: 'Close',
  more: 'More',
  fork: 'Fork',
  forkDialog: 'Fork',
  forkInstructions: 'Instructions',
  forkTitle: 'Title',
  skillList: 'Skills',
  questionForm: 'Question',
  questionOther: 'Other',
  submitAnswer: 'Submit answer',
  dismissQuestion: 'Dismiss',
  transcript: 'Transcript',
  runsTab: 'Runs',
  transcriptRuns: 'Recorded runs',
  contextBar: 'Context',
  autoCompact: 'Auto-compact',
} as const;

export const STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  backlog: 'Backlog',
  todo: 'Todo',
  running: 'Running',
  waiting: 'Waiting',
  'needs-me': 'Needs me',
  done: 'Done',
};

export const LISTENER_ARGS = ['internal', 'listen'] as const;

const UNLOCK_WAIT_MS = 15_000;
const STATUS_TIMEOUT_MS = 60_000;
const LOG_TIMEOUT_MS = 30_000;

export interface TaskWorld {
  readonly board: Board;
  readonly user: BoardUser;
  readonly key: UnlockedKey;
  readonly machine: EnrolledMachine;
  readonly stubLog: string;
  startListener(): void;
  stopListener(): Promise<void>;
}

export interface WorldOptions {
  readonly listener: boolean;
  readonly skills?: readonly string[];
}

function writeSkills(home: string, skills: readonly string[]): void {
  for (const name of skills) {
    const dir = path.join(home, '.claude', 'skills', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Skill ${name} for the task page tests\n---\n\nUse ${name}.\n`,
    );
  }
}

export async function createWorld(board: Board, options: WorldOptions): Promise<TaskWorld> {
  const user = await noLoginUser(board);
  const key = await unlockedKey(board, user, DEFAULT_PASSPHRASE);
  const stubLog = board.tmp.path('stub-claude.jsonl');
  const machine = await enrolledMachine(board, user, {
    key,
    name: 'task-page',
    env: { STUB_CLAUDE_LOG: stubLog },
  });
  const workdir = machine.tmp.path('workdir');
  mkdirSync(workdir, { recursive: true });
  const added = await machine.cli(['dirs', 'add', workdir]);
  if (added.code !== 0) {
    throw new Error(`rumo dirs add exited ${added.code}\n${added.stdout}${added.stderr}`);
  }
  writeSkills(machine.tmp.home, options.skills ?? []);
  let listener: RunningCli | null = null;
  const world: TaskWorld = {
    board,
    user,
    key,
    machine,
    stubLog,
    startListener: () => {
      listener ??= machine.start(LISTENER_ARGS);
    },
    stopListener: async () => {
      const running = listener;
      listener = null;
      await running?.stop();
    },
  };
  if (options.listener) world.startListener();
  return world;
}

export interface WorldHolder {
  get(): Promise<TaskWorld>;
}

export function useWorld(harness: PlaywrightBoardHandle, options: WorldOptions): WorldHolder {
  let created: Promise<TaskWorld> | null = null;
  harness.beforeStop(async () => {
    const pending = created;
    created = null;
    const world = await pending?.catch(() => null);
    if (world === null || world === undefined) return;
    try {
      await world.stopListener();
      await shutdownWorkers(world.machine);
    } finally {
      killStubTree(world.stubLog);
    }
  });
  return {
    get: () => {
      created ??= createWorld(harness.board, options);
      return created;
    },
  };
}

export async function newTask(world: TaskWorld, input: TaskInput): Promise<CreatedTask> {
  return createTask(world.board, world.user, world.key, input);
}

export async function waitForStatus(
  world: TaskWorld,
  id: string,
  status: TaskStatus,
  timeout = STATUS_TIMEOUT_MS,
): Promise<void> {
  await expect
    .poll(async () => (await world.user.ok('client.tasks.get', { id })).task.status, { timeout })
    .toBe(status);
}

export async function taskOf(world: TaskWorld, id: string) {
  return (await world.user.ok('client.tasks.get', { id })).task;
}

export interface StubLogEntry {
  readonly kind: string;
  readonly [field: string]: unknown;
}

export function readStubLog(file: string): StubLogEntry[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as StubLogEntry);
}

export function stubStdin(file: string): string[] {
  return readStubLog(file)
    .filter((entry) => entry.kind === 'stdin')
    .map((entry) => String(entry.text));
}

export function stubInterrupts(file: string, pid?: number): number {
  return readStubLog(file).filter(
    (entry) =>
      (entry.kind === 'signal' || entry.kind === 'stdin-closed') &&
      (pid === undefined || entry.pid === pid),
  ).length;
}

export function stubRunPid(file: string, marker: string): number {
  const entry = readStubLog(file).find(
    (candidate) => candidate.kind === 'stdin' && String(candidate.text).includes(marker),
  );
  if (typeof entry?.pid !== 'number') throw new Error(`no stub run received ${marker}`);
  return entry.pid;
}

export async function userNotesOf(world: TaskWorld, id: string): Promise<string[]> {
  const detail = await world.user.ok('client.tasks.get', { id });
  const texts: string[] = [];
  for (const entry of detail.thread) {
    if (entry.author !== 'user') continue;
    for (const kind of ['comment', 'answer'] as const) {
      const binding = bindings.note({ field: 'note.body', taskId: id, author: 'user', kind });
      const opened = await world.key.open(binding, entry.body).catch(() => null);
      if (opened !== null) texts.push(opened);
    }
  }
  return texts;
}

export function stubResumedSessions(file: string): string[] {
  const sessions: string[] = [];
  for (const entry of readStubLog(file)) {
    if (entry.kind !== 'start' || !Array.isArray(entry.argv)) continue;
    const argv = entry.argv as string[];
    const at = argv.indexOf('--resume');
    const session = at === -1 ? undefined : argv[at + 1];
    if (session !== undefined) sessions.push(session);
  }
  return sessions;
}

export async function expectStdinContaining(
  world: TaskWorld,
  text: string,
  since = 0,
): Promise<void> {
  await expect
    .poll(
      () =>
        stubStdin(world.stubLog)
          .slice(since)
          .some((entry) => entry.includes(text)),
      {
        timeout: LOG_TIMEOUT_MS,
      },
    )
    .toBe(true);
}

export async function waitForRunStart(world: TaskWorld, marker: string): Promise<void> {
  await expect
    .poll(() => stubStdin(world.stubLog).some((entry) => entry.includes(marker)), {
      timeout: STATUS_TIMEOUT_MS,
    })
    .toBe(true);
}

export async function unlockIfAsked(page: Page, passphrase: string): Promise<void> {
  const field = page.getByLabel(UNLOCK_NAMES.passphrase);
  const board = page.getByRole('link', { name: NAMES.boardLink });
  await expect(field.or(unlockedShell(page))).toBeVisible({
    timeout: UNLOCK_WAIT_MS,
  });
  if (!(await field.isVisible())) return;
  await field.fill(passphrase);
  await page.getByRole('button', { name: UNLOCK_NAMES.unlock }).click();
  await expect(board).toBeVisible({ timeout: UNLOCK_WAIT_MS });
}

export async function openBoard(page: Page, world: TaskWorld): Promise<void> {
  await page.goto(world.board.url);
  await unlockIfAsked(page, world.key.passphrase);
}

export interface OpenTaskOptions {
  readonly clock?: boolean;
}

export async function openTask(
  page: Page,
  world: TaskWorld,
  task: Pick<CreatedTask, 'title'>,
  options: OpenTaskOptions = {},
): Promise<void> {
  if (options.clock === true) await page.clock.install();
  await openBoard(page, world);
  await page.getByRole('link', { name: task.title }).first().click();
  await expect(page.getByRole('heading', { name: task.title })).toBeVisible();
}

export function actionPanel(page: Page): Locator {
  return page.getByRole('region', { name: NAMES.actionPanel });
}

export function replyBox(page: Page): Locator {
  return actionPanel(page).getByRole('textbox', { name: NAMES.reply });
}

export function panelButton(page: Page, name: string): Locator {
  return actionPanel(page).getByRole('button', { name, exact: true });
}

async function openMore(page: Page): Promise<void> {
  await actionPanel(page).getByRole('button', { name: NAMES.more, exact: true }).click();
}

// The box ignores a click that lands just after its buttons changed, so a click can have to be repeated.
export async function sendFromBox(page: Page, name: string): Promise<void> {
  const box = replyBox(page);
  await expect(async () => {
    if ((await box.inputValue()) !== '') await panelButton(page, name).click({ timeout: 1_000 });
    await expect(box).toHaveValue('', { timeout: 2_000 });
  }).toPass();
}

const TOP_MENU_ACTIONS: ReadonlySet<string> = new Set([
  NAMES.rerunFresh,
  NAMES.moveToBacklog,
  NAMES.close,
  NAMES.stop,
]);

async function openTopMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Task actions menu', exact: true }).click();
}

export async function panelAction(page: Page, name: string): Promise<void> {
  await expect(actionPanel(page)).toBeVisible();
  const direct = panelButton(page, name);
  if ((await direct.count()) > 0) {
    await direct.click();
    return;
  }
  if (TOP_MENU_ACTIONS.has(name)) await openTopMenu(page);
  else await openMore(page);
  await page.getByRole('menuitem', { name, exact: true }).click();
}

export async function expectPanelAction(page: Page, name: string): Promise<void> {
  await expect(actionPanel(page)).toBeVisible();
  const direct = panelButton(page, name);
  if ((await direct.count()) > 0) {
    await expect(direct).toBeVisible();
    return;
  }
  if (TOP_MENU_ACTIONS.has(name)) await openTopMenu(page);
  else await openMore(page);
  await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
}

export async function submitShortcut(page: Page): Promise<string> {
  const apple = await page.evaluate(() => {
    const reported = (navigator as { userAgentData?: { platform?: string } }).userAgentData
      ?.platform;
    const platform = reported === undefined || reported === '' ? navigator.platform : reported;
    return /mac|iphone|ipad|ipod/i.test(platform);
  });
  return apple ? 'Meta+Enter' : 'Control+Enter';
}

export function detailPill(page: Page, label: string): Locator {
  return page.getByRole('combobox', { name: new RegExp(`^${label}:`) });
}

export async function taskMenuItem(page: Page, name: string): Promise<void> {
  await openTopMenu(page);
  await page.getByRole('menuitem', { name, exact: true }).click();
}

export function thread(page: Page): Locator {
  return page.getByRole('region', { name: NAMES.thread });
}

export function statusBadge(page: Page): Locator {
  return page.getByRole('status', { name: NAMES.statusBadge });
}

export async function expectBadge(page: Page, status: TaskStatus): Promise<void> {
  await expect(statusBadge(page)).toHaveText(STATUS_LABELS[status], {
    timeout: STATUS_TIMEOUT_MS,
  });
}

// The compatibility matrix also runs these journeys against a client where the question is a form.
export function questionForm(page: Page): Locator {
  const name = { name: NAMES.questionForm };
  return page.getByRole('group', name).or(page.getByRole('form', name));
}

export function runsTab(page: Page): Locator {
  return page.getByRole('region', { name: NAMES.runsTab });
}

export async function caretOffset(field: Locator): Promise<number | null> {
  return field.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
      return element.selectionStart;
    }
    return window.getSelection()?.anchorOffset ?? null;
  });
}

export async function typeInto(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.pressSequentially(text);
}

export async function addAgentNotes(
  world: TaskWorld,
  task: Pick<CreatedTask, 'id'>,
  count: number,
): Promise<void> {
  const binding = bindings.note({
    field: 'note.body',
    taskId: task.id,
    author: 'agent',
    kind: 'comment',
  });
  for (let index = 0; index < count; index += 1) {
    await world.machine.ok('machine.add-note', {
      id: task.id,
      author: 'agent',
      kind: 'comment',
      body: await world.key.seal(binding, `Thread note ${index} with enough text to take a line`),
    });
  }
}

export interface SeededEvent {
  readonly kind: 'text' | 'thinking' | 'tool_use' | 'result' | 'note' | 'context';
  readonly data: Readonly<Record<string, unknown>>;
}

export async function seedTranscriptRun(
  world: TaskWorld,
  task: Pick<CreatedTask, 'id'>,
  runId: string,
  events: readonly SeededEvent[],
): Promise<void> {
  const startedAt = new Date().toISOString();
  const batch = await Promise.all(
    events.map(async (event, seq) => ({
      seq,
      at: startedAt,
      parent: null,
      kind: event.kind,
      data: await world.key.seal(
        bindings.transcript({ field: 'tr.data', taskId: task.id, runId, seq }),
        JSON.stringify(event.data),
      ),
    })),
  );
  await world.machine.ok('machine.transcript', {
    id: task.id,
    runId,
    startedAt,
    sessionId: null,
    resumed: false,
    events: batch,
  });
}

export function askPrompt(questions: readonly unknown[]): string {
  return `#stub: ask ${JSON.stringify({ questions })}`;
}

export const COLOUR_QUESTION = {
  header: 'Colour',
  question: 'Which colour should the badge use?',
  multiSelect: false,
  options: [
    { label: 'Red', description: 'A warm colour' },
    { label: 'Blue', description: 'A cool colour', recommended: true },
    { label: 'Green', description: 'A natural colour' },
  ],
} as const;

export const SCOPE_QUESTION = {
  header: 'Scope',
  question: 'How far should the change reach?',
  multiSelect: false,
  options: [
    { label: 'Narrow', description: 'Only the badge' },
    { label: 'Wide', description: 'Every badge' },
  ],
} as const;

export async function findFork(world: TaskWorld, parentId: string): Promise<string> {
  const forkId = async () => {
    const { tasks } = await world.user.ok('client.tasks.list', {});
    return tasks.find((task) => task.parentId === parentId)?.id ?? null;
  };
  await expect.poll(forkId, { timeout: STATUS_TIMEOUT_MS }).not.toBeNull();
  const id = await forkId();
  if (id === null) throw new Error(`no fork of ${parentId}`);
  return id;
}

export async function releaseTask(world: TaskWorld, id: string): Promise<void> {
  await world.user.call('client.tasks.stop', { id });
}

export async function fieldText(field: Locator): Promise<string> {
  return field.evaluate((element) =>
    element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
      ? element.value
      : (element.textContent ?? ''),
  );
}

export async function isTopmost(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit !== null && element.contains(hit);
  });
}
