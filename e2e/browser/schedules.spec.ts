import { randomBytes, randomUUID } from 'node:crypto';

import { bindings } from '@rumo/sealing';
import { expect, test, type Page } from '@playwright/test';

import type { RouteOutput } from '../src/client/contract-client.js';
import { unlockInPage } from '../src/fixtures/browser.js';
import { unlockedKey, type UnlockedKey } from '../src/fixtures/keys.js';
import { enrolledMachine, type EnrolledMachine } from '../src/fixtures/machines.js';
import { noLoginUser, type BoardUser } from '../src/fixtures/users.js';
import { setClockOffset } from '../src/harness/clock.js';
import { useBoard } from '../src/harness/playwright.js';
import { createTask } from '../src/fixtures/tasks.js';
import { startWorker, unlockIfAsked } from '../src/steps/board.js';
import { chooseProject } from '../src/steps/project-menu.js';
import { registerDirectory } from '../src/steps/directories.js';
import { NAMES } from '../src/steps/scenario.js';

type UiSchedule = RouteOutput<'client.schedules.list'>['schedules'][number];

const HOUR_MS = 3_600_000;
const SECOND_PROJECT = 'Second project';

test.describe('Automation page, schedules', () => {
  const harness = useBoard({
    parts: ['api', 'web', 'cli'],
    features: ['schedules', 'projects', 'directories', 'feeds'],
    auth: 'no-login',
  });

  interface Setup {
    readonly user: BoardUser;
    readonly key: UnlockedKey;
    readonly machine: EnrolledMachine;
    readonly secondProject: string;
  }

  let setup: Setup | null = null;

  test.beforeAll(() => {
    setup = null;
  });

  const prepare = async (): Promise<Setup> => {
    if (setup !== null) return setup;
    const { board } = harness;
    const user = await noLoginUser(board);
    const key = await unlockedKey(board, user);
    const machine = await enrolledMachine(board, user, { key, name: 'schedules', init: false });
    await registerDirectory(machine, key);
    const secondProject = randomUUID();
    await user.ok('client.projects.create', {
      id: secondProject,
      name: await key.seal(bindings.projectName(secondProject), SECOND_PROJECT),
      icon: null,
    });
    setup = { user, key, machine, secondProject };
    return setup;
  };

  const addSchedule = async (
    title: string,
    options: { project?: string; startAt?: string } = {},
  ): Promise<string> => {
    const { key, machine } = await prepare();
    const id = `sched-${randomBytes(5).toString('hex')}`;
    await machine.ok('machine.add-schedule', {
      id,
      title: await key.seal(bindings.title({ schedule: id }), title),
      input: await key.seal(
        bindings.input({ origin: { schedule: id }, creator: 'user' }),
        `prompt of ${title}`,
      ),
      everyMs: HOUR_MS,
      ...(options.project === undefined ? {} : { projectId: options.project }),
      ...(options.startAt === undefined ? {} : { startAt: options.startAt }),
    });
    return id;
  };

  const stored = async (id: string): Promise<UiSchedule | undefined> => {
    const { user } = await prepare();
    return (await user.ok('client.schedules.list', {})).schedules.find((entry) => entry.id === id);
  };

  const openPage = async (page: Page): Promise<void> => {
    const { key } = await prepare();
    await page.goto(harness.board.url);
    await unlockInPage(page, key.passphrase);
    await page.getByRole('link', { name: /^automation$/i }).click();
  };

  const pickProject = async (page: Page, name: string | RegExp): Promise<void> => {
    await chooseProject(page, name);
  };

  const rowOf = (page: Page, title: string) =>
    page
      .getByRole('listitem')
      .filter({ hasText: title })
      .or(page.getByRole('row').filter({ hasText: title }))
      .first();

  test('[web-067] lists the schedules of one project and of all projects', async ({ page }) => {
    const { secondProject } = await prepare();
    const inDefault = `default ${randomBytes(3).toString('hex')}`;
    const inSecond = `second ${randomBytes(3).toString('hex')}`;
    await addSchedule(inDefault);
    await addSchedule(inSecond, { project: secondProject });
    await openPage(page);

    await pickProject(page, NAMES.allProjects);
    await expect(rowOf(page, inDefault)).toBeVisible();
    await expect(rowOf(page, inSecond)).toBeVisible();

    await pickProject(page, SECOND_PROJECT);
    await expect(rowOf(page, inSecond)).toBeVisible();
    await expect(rowOf(page, inDefault)).toHaveCount(0);
  });

  test('[web-067] pauses and resumes a schedule', async ({ page }) => {
    const title = `pausable ${randomBytes(3).toString('hex')}`;
    const id = await addSchedule(title);
    await openPage(page);
    await pickProject(page, NAMES.allProjects);
    const row = rowOf(page, title);

    await row.getByRole('button', { name: /^pause\b/i }).click();
    await expect.poll(async () => (await stored(id))?.paused).toBe(true);

    await row.getByRole('button', { name: /^resume\b/i }).click();
    await expect.poll(async () => (await stored(id))?.paused).toBe(false);
  });

  test('[web-067] deletes a schedule', async ({ page }) => {
    const title = `deletable ${randomBytes(3).toString('hex')}`;
    const id = await addSchedule(title);
    await openPage(page);
    await pickProject(page, NAMES.allProjects);

    await rowOf(page, title)
      .getByRole('button', { name: /^delete\b/i })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^(delete|confirm)$/i })
      .click();

    await expect.poll(async () => await stored(id)).toBeUndefined();
    await expect(rowOf(page, title)).toHaveCount(0);
  });

  test('[web-067] edits the title and the prompt of a schedule', async ({ page }) => {
    const { key } = await prepare();
    const title = `editable ${randomBytes(3).toString('hex')}`;
    const edited = `${title} edited`;
    const id = await addSchedule(title);
    await openPage(page);
    await pickProject(page, NAMES.allProjects);

    await rowOf(page, title)
      .getByRole('button', { name: /^edit\b/i })
      .click();
    const form = page.getByRole('dialog');
    await form.getByLabel(NAMES.title).fill(edited);
    await form.getByLabel(NAMES.prompt).fill('edited prompt');
    await form.getByRole('button', { name: /^save schedule$/i }).click();

    await expect
      .poll(async () => {
        const schedule = await stored(id);
        if (schedule === undefined) return null;
        return [
          await key.open(bindings.title({ schedule: id }), schedule.title),
          await key.open(
            bindings.input({ origin: { schedule: id }, creator: 'user' }),
            schedule.input,
          ),
        ];
      })
      .toEqual([edited, 'edited prompt']);
    await expect(rowOf(page, edited)).toBeVisible();
  });

  test('[web-115] the machine filter lives in the URL and survives a reload', async ({ page }) => {
    const { key, machine } = await prepare();
    const title = `unpinned ${randomBytes(3).toString('hex')}`;
    await addSchedule(title);
    await openPage(page);
    await pickProject(page, NAMES.allProjects);

    const filter = page.getByRole('combobox', { name: 'Machine' });
    await filter.click();
    await page.getByRole('option', { name: machine.name }).click();
    await expect(page).toHaveURL(new RegExp(`machine=${machine.name}`));

    await page.reload();
    await unlockIfAsked(page, key.passphrase);
    await expect(filter).toHaveValue(machine.name);
    await expect(page.getByRole('list', { name: 'Any machine' }).getByText(title)).toBeVisible();
  });

  test('[web-067] [web-111] the form moves a schedule to a worker directory and back to any machine', async ({
    page,
  }) => {
    const { user, key } = await prepare();
    const worker = await startWorker(
      harness.board,
      { user, key, url: harness.board.url },
      { listen: false, grant: false },
    );
    const title = `movable ${randomBytes(3).toString('hex')}`;
    const id = await addSchedule(title);
    try {
      await openPage(page);
      await pickProject(page, NAMES.allProjects);

      await rowOf(page, title)
        .getByRole('button', { name: /^edit\b/i })
        .click();
      const form = page.getByRole('dialog');
      const runsOn = form.getByRole('combobox', { name: /^runs on:/i });
      await expect(runsOn).toBeEnabled();
      await runsOn.click();
      await page
        .getByRole('group', { name: worker.machine.name })
        .getByRole('option', { name: worker.directory })
        .click();
      await form.getByRole('button', { name: /^save schedule$/i }).click();

      await expect.poll(async () => (await stored(id))?.machine).toBe(worker.machine.name);
      const pinned = await stored(id);
      expect(pinned?.directoryId).not.toBeNull();
      expect(
        await key.open(
          bindings.input({
            origin: { schedule: id },
            creator: 'user',
            directoryId: pinned?.directoryId ?? null,
          }),
          pinned?.input ?? '',
        ),
      ).toBe(`prompt of ${title}`);
      await expect(rowOf(page, title)).toContainText(worker.machine.name);

      await rowOf(page, title)
        .getByRole('button', { name: /^edit\b/i })
        .click();
      await form.getByRole('combobox', { name: /^runs on:/i }).click();
      await page.getByRole('option', { name: /^any machine/i }).click();
      await form.getByRole('button', { name: /^save schedule$/i }).click();

      await expect.poll(async () => (await stored(id))?.machine).toBeNull();
      await expect(rowOf(page, title)).toContainText('Any machine');
    } finally {
      await worker.stop();
    }
  });

  test('[web-067] a paused schedule does not fire when the test clock passes its next time', async ({
    page,
  }) => {
    const { machine } = await prepare();
    const suffix = randomBytes(3).toString('hex');
    const pausedTitle = `paused ${suffix}`;
    const controlTitle = `control ${suffix}`;
    const startAt = new Date(Date.now() + HOUR_MS).toISOString();
    const pausedId = await addSchedule(pausedTitle, { startAt });
    const controlId = await addSchedule(controlTitle, { startAt });
    const pausedOccurrence = (await stored(pausedId))?.occurrenceTaskId;
    const controlOccurrence = (await stored(controlId))?.occurrenceTaskId;
    expect(pausedOccurrence).toBeTruthy();
    expect(controlOccurrence).toBeTruthy();

    await openPage(page);
    await pickProject(page, NAMES.allProjects);
    await rowOf(page, pausedTitle)
      .getByRole('button', { name: /^pause\b/i })
      .click();
    await expect.poll(async () => (await stored(pausedId))?.paused).toBe(true);

    setClockOffset(harness.board, 2 * 3600);
    try {
      const control = await machine.call('machine.claim-task', {
        id: controlOccurrence as string,
        machine: machine.name,
      });
      expect(control.ok).toBe(true);
      const paused = await machine.call('machine.claim-task', {
        id: pausedOccurrence as string,
        machine: machine.name,
      });
      expect(paused.ok).toBe(false);
    } finally {
      setClockOffset(harness.board, 0);
    }
  });

  const COUNTS = { listed: 2, created: 1, requeued: 0, rescheduled: 0, closed: 1, failed: 0 };

  const publishFeeds = async (name: string, feed: Record<string, unknown>): Promise<void> => {
    const { user, key } = await prepare();
    const machine = await enrolledMachine(harness.board, user, { key, name, init: false });
    const document = JSON.stringify({ feeds: [feed] });
    await machine.ok('machine.set-feeds', {
      feeds: await key.seal(bindings.machineDocument('machine.feeds', name), document),
      index: await key.blindIndex(document),
    });
  };

  test('[web-116] a feed shows its past runs, its last run links to its tasks and an older CLI says so', async ({
    page,
  }) => {
    const { user, key } = await prepare();
    const suffix = randomBytes(3).toString('hex');
    const open = await createTask(harness.board, user, key, {
      prompt: `open ${suffix}`,
      title: `open ${suffix}`,
      status: 'backlog',
    });
    const closed = await createTask(harness.board, user, key, {
      prompt: `closed ${suffix}`,
      title: `closed ${suffix}`,
      status: 'backlog',
    });
    await user.ok('client.tasks.set-closed', { id: closed.id, closed: true });
    const hours = (count: number): string => new Date(Date.now() - count * HOUR_MS).toISOString();
    const fresh = `fresh-${suffix}`;
    const old = `old-${suffix}`;
    await publishFeeds(`feeder-${suffix}`, {
      id: `feed${suffix}fresh0`,
      name: fresh,
      integration: 'e2e:issues',
      action: 'list',
      every: 3600,
      status: 'idle',
      paused: false,
      last: {
        startedAt: hours(1),
        at: hours(1),
        ok: true,
        counts: COUNTS,
        tasks: [
          { id: open.id, outcome: 'created' },
          { id: closed.id, outcome: 'closed' },
        ],
      },
      history: [{ startedAt: hours(2), at: hours(2), ok: true, counts: COUNTS }],
    });
    await publishFeeds(`legacy-${suffix}`, {
      id: `feed${suffix}old0000`,
      name: old,
      integration: 'e2e:issues',
      action: 'list',
      every: 3600,
      status: 'idle',
      paused: false,
      last: { at: hours(1), ok: true, counts: COUNTS },
    });

    await openPage(page);
    await pickProject(page, NAMES.allProjects);
    await page.getByRole('radiogroup', { name: 'Automation' }).getByText('Feeds').click();
    await page.getByRole('button', { name: `Show runs of ${fresh}` }).click();
    const runs = page.getByRole('region', { name: `Runs of ${fresh}` });
    await expect(runs.getByRole('listitem')).toHaveCount(2);

    await page.getByRole('button', { name: `Show runs of ${old}` }).click();
    await expect(
      page
        .getByRole('region', { name: `Runs of ${old}` })
        .getByText(/^History needs a newer CLI on /),
    ).toBeVisible();

    await runs.getByRole('link', { name: closed.title }).click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${closed.id}$`));
    await expect(page.getByRole('heading', { name: closed.title })).toBeVisible();
  });

  test('[web-115] an old /schedules link lands on /automation and keeps its filter', async ({
    page,
  }) => {
    const { key, machine } = await prepare();
    await page.goto(`${harness.board.url}/schedules?machine=${machine.name}`);
    await unlockIfAsked(page, key.passphrase);
    await expect(page).toHaveURL(new RegExp(`/automation\\?machine=${machine.name}`));
    await expect(page.getByRole('combobox', { name: 'Machine' })).toHaveValue(machine.name);
  });
});
