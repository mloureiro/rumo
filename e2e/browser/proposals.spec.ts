import { writeFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { useBoard } from '../src/harness/playwright.js';
import {
  BOARD_NAMES,
  POLL_TIMEOUT_MS,
  RUN_TIMEOUT_MS,
  UI_TIMEOUT_MS,
  backlogCount,
  createTitled,
  openBacklog,
  openTaskPage,
  openText,
  proposalRow,
  seedAccount,
  startWorker,
  statusOf,
  stdinMessages,
  uniqueTitle,
  waitForStatus,
  type Account,
  type Worker,
} from '../src/steps/board.js';

const START_PROPOSAL = 'Start';
const REVIEW_PROPOSAL = 'Review…';
const DISCARD_PROPOSAL = 'Discard';
const UNDO_DISCARD = 'Undo';

interface Proposal {
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

async function proposeFromRun(account: Account, worker: Worker): Promise<Proposal> {
  const title = uniqueTitle('proposal');
  const body = `proposal body ${uniqueTitle('text')}`;
  const file = worker.machine.tmp.path(`${title.replaceAll(' ', '-')}.md`);
  writeFileSync(file, `#stub: done\n${body}\n`);
  const parentTitle = uniqueTitle('proposer');
  const parentId = await createTitled(account, parentTitle, {
    prompt: `${parentTitle}\n#stub: rumo add --title "${title}" --file ${file}`,
    status: 'todo',
  });
  await waitForStatus(account, parentId, 'needs-me');

  const listed = await account.user.ok('client.tasks.list', {});
  for (const task of listed.tasks) {
    if (task.createdBy !== 'agent' || task.status !== 'backlog') continue;
    if ((await openText(account, task.id, 'title', task.title)) === title) {
      return { id: task.id, title, body };
    }
  }
  throw new Error(`the run did not propose "${title}"`);
}

async function startFromTaskPage(page: Page, account: Account, proposal: Proposal): Promise<void> {
  await openTaskPage(page, account, proposal.id);
  await expect(page.getByRole('heading', { name: proposal.title })).toBeVisible({
    timeout: UI_TIMEOUT_MS,
  });
  await page.getByRole('button', { name: START_PROPOSAL, exact: true }).click();
}

async function reviewFromBacklog(page: Page, account: Account, proposal: Proposal): Promise<void> {
  await openBacklog(page, account);
  await expect(proposalRow(page, proposal.title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await proposalRow(page, proposal.title).getByRole('button', { name: REVIEW_PROPOSAL }).click();
}

test.describe('proposals', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['machine-grant', 'proposal-seen'],
    auth: 'no-login',
  });
  let worker: Worker | null = null;

  test.beforeEach(async () => {
    worker = await startWorker(harness.board, await seedAccount(harness.board));
  });

  test.afterEach(async () => {
    await worker?.stop();
    worker = null;
  });

  test('[api-056] an agent-created task is a Backlog proposal that no machine claims', async () => {
    test.setTimeout(RUN_TIMEOUT_MS * 2);
    const account = await seedAccount(harness.board);
    const proposal = await proposeFromRun(account, worker as Worker);

    const found = (await account.user.ok('client.tasks.get', { id: proposal.id })).task;
    expect(found.createdBy).toBe('agent');
    expect(found.status).toBe('backlog');
    expect(found.proposed).toBe(true);
    expect(await openText(account, proposal.id, 'input', found.input, 'agent')).toContain(
      proposal.body,
    );

    const tick = uniqueTitle('tick');
    const tickId = await createTitled(account, tick, {
      prompt: `${tick}\n#stub: done`,
      status: 'todo',
    });
    await waitForStatus(account, tickId, 'needs-me');
    const after = (await account.user.ok('client.tasks.get', { id: proposal.id })).task;
    expect(after.status).toBe('backlog');
    expect(after.machine).toBeNull();
    expect(after.input).toBe(found.input);
  });

  test('[api-056] after the user moves the proposal to Todo it is claimed with the prompt re-sealed as the user', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 2);
    const account = await seedAccount(harness.board);
    const proposal = await proposeFromRun(account, worker as Worker);
    const agentEnvelope = (await account.user.ok('client.tasks.get', { id: proposal.id })).task
      .input;

    await startFromTaskPage(page, account, proposal);
    await page.getByRole('dialog').getByRole('button', { name: BOARD_NAMES.start }).click();

    await waitForStatus(account, proposal.id, 'needs-me');
    const claimed = (await account.user.ok('client.tasks.get', { id: proposal.id })).task;
    expect(claimed.machine).not.toBeNull();
    expect(claimed.input).not.toBe(agentEnvelope);
    expect(await openText(account, proposal.id, 'input', claimed.input, 'user')).toContain(
      proposal.body,
    );
  });

  test("[web-030] Review… on the Backlog page shows the editable prompt and the run receives the edit as the user's", async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 2);
    const account = await seedAccount(harness.board);
    const proposal = await proposeFromRun(account, worker as Worker);
    const agentEnvelope = (await account.user.ok('client.tasks.get', { id: proposal.id })).task
      .input;
    await reviewFromBacklog(page, account, proposal);

    const dialog = page.getByRole('dialog');
    const prompt = dialog.getByRole('textbox', { name: BOARD_NAMES.prompt });
    await expect(prompt).toHaveValue(new RegExp(proposal.body), { timeout: UI_TIMEOUT_MS });
    const edited = `edited by the user ${uniqueTitle('text')}`;
    await prompt.fill(`#stub: done\n${edited}`);
    await dialog.getByRole('button', { name: BOARD_NAMES.start }).click();

    await waitForStatus(account, proposal.id, 'needs-me');
    const received = stdinMessages((worker as Worker).stubLog());
    expect(received.some((message) => message.includes(edited))).toBe(true);
    expect(received.some((message) => message.includes(proposal.body))).toBe(false);
    const stored = (await account.user.ok('client.tasks.get', { id: proposal.id })).task;
    expect(stored.input).not.toBe(agentEnvelope);
    expect(await openText(account, proposal.id, 'input', stored.input, 'user')).toContain(edited);
  });

  test('[web-053] Discard on the Backlog page closes the proposal and it is listed in Closed', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 2);
    const account = await seedAccount(harness.board);
    const proposal = await proposeFromRun(account, worker as Worker);
    await openBacklog(page, account);
    await expect(proposalRow(page, proposal.title)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await proposalRow(page, proposal.title).getByRole('button', { name: DISCARD_PROPOSAL }).click();
    await expect(
      proposalRow(page, proposal.title).getByRole('button', { name: DISCARD_PROPOSAL }),
    ).toHaveCount(0, { timeout: UI_TIMEOUT_MS });
    await expect
      .poll(
        async () => (await account.user.ok('client.tasks.get', { id: proposal.id })).task.closed,
        {
          timeout: UI_TIMEOUT_MS,
        },
      )
      .toBe(true);
    expect(await statusOf(account, proposal.id)).toBe('backlog');

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: /^closed/i })
      .click();
    await expect(
      page.getByRole('list', { name: 'Closed tasks' }).getByRole('link', { name: proposal.title }),
    ).toBeVisible({ timeout: UI_TIMEOUT_MS });
  });

  test('[web-126] Discard on the Backlog page leaves a notice and Undo brings the proposal back', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 2);
    const account = await seedAccount(harness.board);
    const proposal = await proposeFromRun(account, worker as Worker);
    await openBacklog(page, account);
    await expect(proposalRow(page, proposal.title)).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await proposalRow(page, proposal.title).getByRole('button', { name: DISCARD_PROPOSAL }).click();
    const notice = proposalRow(page, proposal.title);
    await expect(notice).toContainText('discarded. It is in Closed.', { timeout: UI_TIMEOUT_MS });
    await expect
      .poll(
        async () => (await account.user.ok('client.tasks.get', { id: proposal.id })).task.closed,
        { timeout: UI_TIMEOUT_MS },
      )
      .toBe(true);

    await notice.getByRole('button', { name: UNDO_DISCARD }).click();
    await expect(
      proposalRow(page, proposal.title).getByRole('button', { name: REVIEW_PROPOSAL }),
    ).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(page.getByText('discarded. It is in Closed.')).toHaveCount(0);
    await expect
      .poll(
        async () => (await account.user.ok('client.tasks.get', { id: proposal.id })).task.closed,
        { timeout: UI_TIMEOUT_MS },
      )
      .toBe(false);
  });

  test('[web-110] Review… marks a proposal seen and the Backlog count drops on a second page of the account', async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 2);
    const account = await seedAccount(harness.board);
    const proposal = await proposeFromRun(account, worker as Worker);
    await openBacklog(page, account);
    await expect(proposalRow(page, proposal.title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
    const unseen = await backlogCount(page);
    expect(unseen).toBeGreaterThan(0);
    const other = await page.context().newPage();
    await openBacklog(other, account);
    await expect.poll(() => backlogCount(other), { timeout: UI_TIMEOUT_MS }).toBe(unseen);

    await proposalRow(page, proposal.title).getByRole('button', { name: REVIEW_PROPOSAL }).click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await expect.poll(() => backlogCount(page), { timeout: UI_TIMEOUT_MS }).toBe(unseen - 1);
    await expect.poll(() => backlogCount(other), { timeout: POLL_TIMEOUT_MS }).toBe(unseen - 1);
  });
});
