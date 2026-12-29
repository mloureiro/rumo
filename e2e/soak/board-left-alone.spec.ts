import { copyFileSync, rmSync, writeFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';
import { bindings } from '@rumo/sealing';

import { launchBoard } from '../src/fixtures/boards.js';
import { cardIn, openBoard, seedAccount } from '../src/steps/board.js';
import { newTaskDialog } from '../src/steps/new-task-dialog.js';
import {
  createWorkerTask,
  enrolWorker,
  pollUntil,
  sleep,
  waitForStatus,
  type Worker,
  type WorkerTask,
} from '../src/steps/worker.js';
import { BUDGETS } from './budgets.js';
import { seedLivedBoard } from './lived-board.js';
import {
  cpuSeconds,
  describeFailures,
  formatTable,
  frequentRoutes,
  isOver,
  readAccess,
  settleAccessLog,
  type AccessLine,
  type Row,
} from './measure.js';

const WINDOW_SECONDS = Number(process.env.SOAK_WINDOW_S ?? 120);
const SETTLE_MS = 30_000;
const AGENT_SETTLE_MS = 10_000;
const WINDOW_CHECK_MS = 5_000;
const WATCH_DROP_TIMEOUT_MS = 30_000;
const EARLY_STOP_FACTOR = 5;
const CHANGES = 5;
const CHANGE_WINDOW_MS = 5_000;
const SLOW_LIST_MS = 700;
const BURST_EVERY_MS = 100;
const MOVE_TIMEOUT_MS = 10_000;
const VERSION_DELAY_MS = 6_000;

interface Move {
  readonly ms: number;
  readonly startedAt: number;
}

const round = (value: number): number => Math.round(value * 10) / 10;

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

const worstOf = <T>(samples: readonly T[], value: (sample: T) => number): T =>
  samples.reduce((worst, sample) => (value(sample) > value(worst) ? sample : worst));

async function moveCard(page: Page, task: WorkerTask, done: () => Promise<unknown>): Promise<Move> {
  const card = cardIn(page, 'needs-me', task.title);
  await expect(card).toBeVisible();
  const startedAt = Date.now();
  await done();
  const left = await card.waitFor({ state: 'hidden', timeout: MOVE_TIMEOUT_MS }).then(
    () => true,
    () => false,
  );
  return { startedAt, ms: left ? Date.now() - startedAt : MOVE_TIMEOUT_MS };
}

test(`[repo-022] a lived board left alone stays within its budgets (${WINDOW_SECONDS} s windows)`, async ({
  page,
}, testInfo) => {
  const accessLog = testInfo.outputPath('access.log');
  const keptFiles = [
    accessLog,
    `${accessLog}.1`,
    testInfo.outputPath('api.log'),
    testInfo.outputPath('worker-listen.log'),
    testInfo.outputPath('table.txt'),
  ];
  const board = await launchBoard({
    auth: 'no-login',
    database: 'pglite',
    web: true,
    label: 'soak',
    env: { ACCESS_LOG: accessLog },
  });
  const rows: Row[] = [];
  let complete = false;
  let worker: Worker | null = null;
  let listener: ReturnType<Worker['listen']> | null = null;

  const linesSince = async (from: number, to: number = Date.now()): Promise<AccessLine[]> => {
    await settleAccessLog(board.url, accessLog);
    return readAccess(accessLog, from, to);
  };

  const leftAlone = async (label: string, requestBudget: number, cpuBudget: number) => {
    const enough = (EARLY_STOP_FACTOR * requestBudget * WINDOW_SECONDS) / 60;
    const from = Date.now();
    const cpu = cpuSeconds(board.api.pid);
    const end = from + WINDOW_SECONDS * 1000;
    while (Date.now() < end) {
      await sleep(Math.min(WINDOW_CHECK_MS, end - Date.now()));
      if (readAccess(accessLog, from, Date.now()).length >= enough) break;
    }
    const to = Date.now();
    const used = cpuSeconds(board.api.pid) - cpu;
    const lines = await linesSince(from, to);
    const seconds = (to - from) / 1000;
    const routes = frequentRoutes(lines);
    const detail = `${lines.length} requests in ${Math.round(seconds)} s`;
    rows.push(
      {
        name: `requests a minute, ${label}`,
        budget: requestBudget,
        measured: round((lines.length * 60) / seconds),
        detail,
        routes,
      },
      {
        name: `API CPU %, ${label}`,
        budget: cpuBudget,
        measured: round((used * 100) / seconds),
        detail: `${round(used)} s of CPU`,
        routes,
      },
    );
  };

  try {
    const account = await seedAccount(board);
    const { user, key } = account;
    worker = await enrolWorker(board, user, key, { name: 'soak', actsAsOwner: true });
    const enrolled = worker;
    const lived = await seedLivedBoard(user, key, enrolled);
    listener = enrolled.listen();
    await openBoard(page, account);
    await sleep(SETTLE_MS);
    // Watch files still there would mean the seed is not where the worker looks for it.
    await pollUntil(() => lived.watchFilesLeft() === 0, {
      timeoutMs: WATCH_DROP_TIMEOUT_MS,
      what: 'the worker to drop the watches of the finished tasks',
    }).catch(() => undefined);
    rows.push({
      name: 'seeded watch files the worker left',
      budget: 0,
      measured: lived.watchFilesLeft(),
      routes: [],
    });

    await leftAlone('no agent', BUDGETS.idleRequestsPerMinute, BUDGETS.idleApiCpuPercent);

    const agent = await createWorkerTask(user, key, {
      prompt: '#stub: sleep 1800',
      place: { machine: enrolled.name, directoryId: enrolled.directoryId },
    });
    await waitForStatus(user, agent.id, 'running');
    await sleep(AGENT_SETTLE_MS);
    await leftAlone('one agent', BUDGETS.agentRequestsPerMinute, BUDGETS.agentApiCpuPercent);
    await waitForStatus(user, agent.id, 'running');

    const changes: (Move & { lines: AccessLine[] })[] = [];
    for (const task of lived.moving.slice(0, CHANGES)) {
      const move = await moveCard(page, task, () => user.ok('client.tasks.done', { id: task.id }));
      const end = move.startedAt + CHANGE_WINDOW_MS;
      await sleep(Math.max(0, end - Date.now()));
      const lines = (await linesSince(move.startedAt, end)).filter((line) =>
        line.path.startsWith('/api/client/'),
      );
      const own = lines.findIndex((line) => line.path.endsWith('/tasks/done'));
      changes.push({ ...move, lines: lines.filter((_, index) => index !== own) });
    }
    const perChange = changes.map((change) => change.lines.length);
    const typical = changes.find((change) => change.lines.length === median(perChange))!;
    const slowest = worstOf(changes, (change) => change.ms);
    rows.push(
      {
        name: 'browser requests for one change',
        budget: BUDGETS.browserRequestsPerChange,
        measured: typical.lines.length,
        detail: `median of ${perChange.join(' ')}, each in ${CHANGE_WINDOW_MS / 1000} s`,
        routes: frequentRoutes(typical.lines),
      },
      {
        name: 'card moves, ms',
        budget: BUDGETS.cardMoveMs,
        measured: slowest.ms,
        detail: `each: ${changes.map((change) => change.ms).join(' ')}`,
        routes: frequentRoutes(await linesSince(slowest.startedAt, slowest.startedAt + slowest.ms)),
      },
    );

    let slowedReads = 0;
    const listRoute = '**/api/client/tasks/list*';
    await page.route(listRoute, async (route) => {
      slowedReads += 1;
      await sleep(SLOW_LIST_MS);
      await route.continue().catch(() => undefined);
    });
    const edits: Promise<unknown>[] = [];
    const rename = async (count: number): Promise<unknown> =>
      user.ok('client.tasks.edit', {
        id: lived.renamed.id,
        title: await key.seal(bindings.title({ task: lived.renamed.id }), `renamed ${count}`),
        input: await key.seal(
          bindings.input({ origin: { task: lived.renamed.id }, creator: 'user' }),
          'renamed',
        ),
        previous: {
          body: await key.seal(
            bindings.note({
              field: 'note.body',
              taskId: lived.renamed.id,
              author: 'user',
              kind: 'event',
            }),
            'renamed',
          ),
        },
      });
    const burstFrom = Date.now();
    const burst = setInterval(() => {
      const edit = rename(edits.length);
      edit.catch(() => undefined);
      edits.push(edit);
    }, BURST_EVERY_MS);
    const slow: Move[] = [];
    let burstPerSecond = 0;
    try {
      await sleep(3_000);
      for (const task of lived.moving.slice(CHANGES)) {
        slow.push(await moveCard(page, task, () => user.ok('client.tasks.done', { id: task.id })));
        await sleep(2_500);
      }
    } finally {
      clearInterval(burst);
      burstPerSecond = round((edits.length * 1000) / (Date.now() - burstFrom));
      await Promise.all(edits);
      await page.unroute(listRoute);
    }
    expect(slowedReads, 'task list reads that were slowed').toBeGreaterThan(0);
    const worstSlow = worstOf(slow, (move) => move.ms);
    rows.push({
      name: 'card moves with a slow list under a burst, ms',
      budget: BUDGETS.slowListCardMoveMs,
      measured: worstSlow.ms,
      detail: `each: ${slow.map((move) => move.ms).join(' ')}; ${burstPerSecond} renames/s, ${slowedReads} slowed reads`,
      routes: frequentRoutes(
        await linesSince(worstSlow.startedAt, worstSlow.startedAt + worstSlow.ms),
      ),
    });

    await page
      .getByRole('button', { name: /^new task$/i })
      .first()
      .click();
    const dialog = newTaskDialog(page);
    const prompt = dialog.getByLabel(/^prompt$/i);
    const typed = 'typed before the server went slow';
    await prompt.fill(typed);
    let slowedChecks = 0;
    await page.route('**/api/version', async (route) => {
      slowedChecks += 1;
      await sleep(VERSION_DELAY_MS);
      await route.continue().catch(() => undefined);
    });
    const openFrom = Date.now();
    let openFor = BUDGETS.dialogStaysOpenMs;
    while (Date.now() - openFrom < BUDGETS.dialogStaysOpenMs) {
      const kept = (await dialog.isVisible()) && (await prompt.inputValue()) === typed;
      if (!kept) {
        openFor = Date.now() - openFrom;
        break;
      }
      await sleep(250);
    }
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    rows.push({
      name: 'New task and its text stay, ms',
      budget: BUDGETS.dialogStaysOpenMs,
      measured: openFor,
      atLeast: true,
      detail: `${slowedChecks} version checks answered ${VERSION_DELAY_MS} ms late`,
      routes: frequentRoutes(await linesSince(openFrom)),
    });
    // A dialog that stayed proves nothing when no check was slow; one that closed is red already.
    if (openFor >= BUDGETS.dialogStaysOpenMs) {
      expect(slowedChecks, 'version checks that were slowed').toBeGreaterThan(1);
    }
    complete = true;
  } finally {
    const table = formatTable(rows);
    console.log(`\n${table}\n`);
    writeFileSync(testInfo.outputPath('table.txt'), `${table}\n`);
    writeFileSync(
      testInfo.outputPath('worker-listen.log'),
      `${listener?.output.stdout ?? ''}${listener?.output.stderr ?? ''}`,
    );
    await worker?.dispose();
    copyFileSync(board.api.logPath, testInfo.outputPath('api.log'));
    await board.stop();
    if (complete && !rows.some(isOver)) {
      for (const file of keptFiles) rmSync(file, { force: true });
    }
    // A later phase that breaks must not hide the numbers already over budget.
    expect.soft(describeFailures(rows)).toBe('');
  }
});
