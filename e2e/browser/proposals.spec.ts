import { writeFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { newTaskId } from '../src/fixtures/tasks.js';
import { useBoard } from '../src/harness/playwright.js';
import {
  BOARD_NAMES,
  POLL_TIMEOUT_MS,
  RUN_TIMEOUT_MS,
  UI_TIMEOUT_MS,
  backlogCount,
  boardLink,
  card,
  cardIn,
  createTitled,
  openBacklog,
  openBoard,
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
const DISCARD_PROPOSAL = 'Discard';
const UNDO_DISCARD = 'Undo';

const FOLLOW_UPS_SWITCH = 'Agent may start its follow-ups';
const STARTED_BY_AGENT = 'Started by agent';

interface Proposal {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly parentId: string;
  readonly parentTitle: string;
}

async function proposeFromRun(
  account: Account,
  worker: Worker,
  options: { readonly asFollowUp?: boolean } = {},
): Promise<Proposal> {
  const title = uniqueTitle('proposal');
  const body = `proposal body ${uniqueTitle('text')}`;
  const file = worker.machine.tmp.path(`${title.replaceAll(' ', '-')}.md`);
  writeFileSync(file, `#stub: done\n${body}\n`);
  const parentTitle = uniqueTitle('proposer');
  const parentId = newTaskId();
  const under = options.asFollowUp === true ? ` --parent ${parentId}` : '';
  await createTitled(account, parentTitle, {
    id: parentId,
    prompt: `${parentTitle}\n#stub: rumo add --title "${title}" --file ${file}${under}`,
    status: 'todo',
  });
  await waitForStatus(account, parentId, 'needs-me');

  const listed = await account.user.ok('client.tasks.list', {});
  for (const task of listed.tasks) {
    if (task.createdBy !== 'agent' || task.status !== 'backlog') continue;
    if ((await openText(account, task.id, 'title', task.title)) === title) {
      return { id: task.id, title, body, parentId, parentTitle };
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

async function startFromBacklog(page: Page, account: Account, proposal: Proposal): Promise<void> {
  await openBacklog(page, account);
  await expect(proposalRow(page, proposal.title)).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await proposalRow(page, proposal.title).getByRole('button', { name: START_PROPOSAL }).click();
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

  test("[web-030] Start in List shows the editable prompt and the run receives the edit as the user's", async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 2);
    const account = await seedAccount(harness.board);
    const proposal = await proposeFromRun(account, worker as Worker);
    const agentEnvelope = (await account.user.ok('client.tasks.get', { id: proposal.id })).task
      .input;
    await startFromBacklog(page, account, proposal);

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

  test('[web-053] Discard in List closes the proposal and it is listed in Closed', async ({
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
      .getByRole('group', { name: 'Filters' })
      .getByRole('button', { name: /^closed/i })
      .click();
    await expect(page.getByRole('list', { name: 'Closed' }).getByRole('link')).toHaveText(
      [proposal.title],
      { timeout: UI_TIMEOUT_MS },
    );
  });

  test('[web-126] Discard in List leaves a notice and Undo brings the proposal back', async ({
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
      proposalRow(page, proposal.title).getByRole('button', { name: START_PROPOSAL }),
    ).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(page.getByText('discarded. It is in Closed.')).toHaveCount(0);
    await expect
      .poll(
        async () => (await account.user.ok('client.tasks.get', { id: proposal.id })).task.closed,
        { timeout: UI_TIMEOUT_MS },
      )
      .toBe(false);
  });

  test('[web-110] Start marks a proposal seen and the count of new proposals drops on a second page of the account', async ({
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

    await proposalRow(page, proposal.title).getByRole('button', { name: START_PROPOSAL }).click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: UI_TIMEOUT_MS });

    await expect.poll(() => backlogCount(page), { timeout: UI_TIMEOUT_MS }).toBe(unseen - 1);
    await expect.poll(() => backlogCount(other), { timeout: POLL_TIMEOUT_MS }).toBe(unseen - 1);
  });
});

test.describe('follow-up switch', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['machine-grant', 'follow-up-start'],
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

  test("[api-056] [api-145] [web-459] [web-461] a follow-up waits as a proposal that the parent's card counts until the user turns the parent's switch on, and then a worker runs it", async ({
    page,
  }) => {
    test.setTimeout(RUN_TIMEOUT_MS * 3);
    const running = worker as Worker;
    const account = await seedAccount(harness.board);
    const followUp = await proposeFromRun(account, running, { asFollowUp: true });
    const received = () =>
      stdinMessages(running.stubLog()).some((message) => message.includes(followUp.body));

    const tick = uniqueTitle('tick');
    const tickId = await createTitled(account, tick, {
      prompt: `${tick}\n#stub: done`,
      status: 'todo',
    });
    await waitForStatus(account, tickId, 'needs-me');
    expect(await statusOf(account, followUp.id)).toBe('backlog');
    expect(received()).toBe(false);

    await openBoard(page, account);
    const parentCard = cardIn(page, 'needs-me', followUp.parentTitle);
    const proposedMark = parentCard.getByRole('link', { name: '1 proposed, open them in List' });
    await expect(proposedMark).toBeVisible({ timeout: UI_TIMEOUT_MS });
    await expect(
      page.getByRole('region', { name: /^proposals/i }).getByRole('article'),
    ).toContainText(followUp.title);

    await running.stop();
    await parentCard.getByRole('link', { name: followUp.parentTitle }).click();
    const section = page.getByRole('region', { name: 'Follow-ups' });
    const row = section.getByRole('listitem').filter({ hasText: followUp.title });
    await expect(row).toContainText('Proposed', { timeout: UI_TIMEOUT_MS });
    const startsFollowUps = page
      .getByRole('region', { name: 'Settings' })
      .getByRole('switch', { name: FOLLOW_UPS_SWITCH });
    await startsFollowUps.click();
    await expect(startsFollowUps).toBeChecked({ timeout: UI_TIMEOUT_MS });
    await expect(row).toContainText('Todo', { timeout: UI_TIMEOUT_MS });

    await boardLink(page).click();
    const started = cardIn(page, 'todo', followUp.title);
    await expect(started.getByRole('img', { name: STARTED_BY_AGENT })).toBeVisible({
      timeout: UI_TIMEOUT_MS,
    });
    await expect(started.getByRole('link', { name: followUp.title })).toHaveAttribute(
      'href',
      `/tasks/${followUp.id}`,
    );
    await expect(proposedMark).toHaveCount(0);
    expect(received()).toBe(false);

    const listener = running.machine.start(['internal', 'listen']);
    try {
      await waitForStatus(account, followUp.id, 'needs-me');
      expect(received()).toBe(true);
      await expect(
        cardIn(page, 'needs-me', followUp.title).getByRole('img', { name: STARTED_BY_AGENT }),
      ).toBeVisible({ timeout: UI_TIMEOUT_MS });
    } finally {
      await listener.stop();
    }
  });
});
