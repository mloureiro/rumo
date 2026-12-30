import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  agentsOf,
  keySetup,
  missing,
  startApp,
  type RealApp,
  keepResumedSessionsRunning,
} from './real.js';
import { until } from './support.js';
import {
  disposeApps,
  startUpdatableApp,
  webReleaseSource,
  type Source,
  type WebSource,
} from './updates-support.js';

const skipped: string | undefined =
  process.platform === 'darwin' ? missing : 'only macOS replaces an app';

describe('the Updates page on a server that updates itself', { timeout: 420_000 }, () => {
  const apps: RealApp[] = [];
  const sources: (Source | WebSource)[] = [];
  let browser: Browser | undefined;

  beforeEach((context) => {
    if (skipped !== undefined) context.skip(skipped);
  });

  afterEach(async () => {
    await browser?.close();
    browser = undefined;
    disposeApps(apps, sources);
  });

  it('[server-app-207] the page stays open through an update queued behind a task and through one forced, and shows the task that came back', async () => {
    const { app, source } = await startUpdatableApp();
    apps.push(app);
    sources.push(source);
    keepResumedSessionsRunning(app.toolDir);
    await app.enrol();
    const directory = join(app.scratch, 'work');
    mkdirSync(directory, { recursive: true });
    expect(app.board(['dirs', 'add', directory]).code).toBe(0);
    const card = async (title: string, seconds: number): Promise<void> => {
      const made = app.board(
        ['schedule', '--json', '--title', title, '--auto-done', `#stub: sleep ${seconds}`],
        { cwd: directory },
      );
      expect(made.code, made.stderr).toBe(0);
      await until(() => agentsOf(app.scratch).length > 0, 'the stub claude process', 90);
    };

    browser = await chromium.launch();
    const page: Page = await browser.newPage();
    page.setDefaultTimeout(180_000);
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });
    const button = (name: string) => page.getByRole('button', { name, exact: true });

    await card('Count the boxes', 40);
    await page.goto(`${app.url}/settings/updates`);
    await page.getByLabel(/passphrase/i).fill(keySetup.passphrase);
    await button('Unlock').click();
    await page.evaluate(() => Reflect.set(window, 'openedOnce', true));

    await button('Check now').click();
    await button('Update when no task runs').click();
    await heading('Version 0.0.1 waits for 1 task').waitFor();
    await page.getByRole('link', { name: 'Count the boxes' }).waitFor();
    await heading('Updated from 0.0.0 to 0.0.1').waitFor();
    expect(await page.evaluate(() => Reflect.get(window, 'openedOnce'))).toBe(true);

    source.publish('0.0.2');
    await card('Fold the flyers', 300);
    await button('Check now').click();
    await heading('Version 0.0.2 is ready').waitFor();
    await button('Update now').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Update now' }).click();
    await heading('Updated from 0.0.1 to 0.0.2').waitFor();
    const row = page.getByRole('listitem').filter({ hasText: 'Fold the flyers' });
    await row.getByText('Came back').waitFor();
    expect(await page.evaluate(() => Reflect.get(window, 'openedOnce'))).toBe(true);
  });

  it('[server-app-231] turned on in the page, a release that appears is installed and shown with nothing pressed', async () => {
    const { app, source } = await startUpdatableApp({
      released: false,
      updatedBefore: true,
      deskTimings: 'first=1000,every=2000,spread=0,gap=0,poll=200,hold=1000,look=500,tick=100',
    });
    apps.push(app);
    sources.push(source);
    keepResumedSessionsRunning(app.toolDir);
    await app.enrol();
    const directory = join(app.scratch, 'work');
    mkdirSync(directory, { recursive: true });
    expect(app.board(['dirs', 'add', directory]).code).toBe(0);
    const made = app.board(
      ['schedule', '--json', '--title', 'Count the boxes', '--auto-done', '#stub: sleep 90'],
      { cwd: directory },
    );
    expect(made.code, made.stderr).toBe(0);
    await until(() => agentsOf(app.scratch).length > 0, 'the stub claude process', 90);

    browser = await chromium.launch();
    const page: Page = await browser.newPage();
    page.setDefaultTimeout(180_000);
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });
    const toggle = page.getByRole('switch', { name: 'Update by itself' });

    await page.goto(`${app.url}/settings/updates`);
    await page.getByLabel(/passphrase/i).fill(keySetup.passphrase);
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    await page.evaluate(() => Reflect.set(window, 'openedOnce', true));
    await toggle.click();
    await page.getByRole('switch', { name: 'Update by itself', checked: true }).waitFor();

    source.publish('0.0.1');
    await heading('Version 0.0.1 waits for 1 task').waitFor();
    await heading('Updated from 0.0.0 to 0.0.1').waitFor();
    expect(await toggle.isChecked()).toBe(true);
    expect(await page.evaluate(() => Reflect.get(window, 'openedOnce'))).toBe(true);
  });

  it('[server-app-221] an open tab says the updated browser client is ready, Reload brings it, and the running task is untouched', async () => {
    let source: WebSource | undefined;
    const env: Record<string, string> = {
      RUMO_KEYCHAIN_PROMPTS: 'off',
      RUMO_DESK_TIMINGS: 'gap=0,poll=200,tick=100',
    };
    const app = await startApp({
      env,
      prepare: async ({ scratch }) => {
        source = await webReleaseSource(scratch);
        sources.push(source);
        source.publish('0.0.5', true);
        env['RUMO_RELEASES_URL'] = source.url;
      },
    });
    apps.push(app);
    keepResumedSessionsRunning(app.toolDir);
    await app.enrol();
    const directory = join(app.scratch, 'work');
    mkdirSync(directory, { recursive: true });
    expect(app.board(['dirs', 'add', directory]).code).toBe(0);
    const made = app.board(
      ['schedule', '--json', '--title', 'Count the boxes', '--auto-done', '#stub: sleep 300'],
      { cwd: directory },
    );
    expect(made.code, made.stderr).toBe(0);
    const id = (JSON.parse(made.stdout) as { id: string }).id;
    const statusOf = (): string | undefined => {
      const listed = app.board(['tasks', '--json']);
      if (listed.code !== 0) return undefined;
      return (JSON.parse(listed.stdout) as { id: string; status: string }[]).find(
        (task) => task.id === id,
      )?.status;
    };
    await until(() => statusOf() === 'running', 'the card running', 90);
    await until(() => agentsOf(app.scratch).length > 0, 'the stub claude process', 60);
    const agents = agentsOf(app.scratch).map((agent) => agent.pid);
    const apiProcess = (): string => readFileSync(join(app.root, 'run/api.pid'), 'utf8');
    const api = apiProcess();

    browser = await chromium.launch();
    const page: Page = await browser.newPage();
    page.setDefaultTimeout(180_000);
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const notice = page.getByText('Version 0.0.5 of this page is ready.');
    const script = (): Promise<string | null> =>
      page.locator('script[type="module"]').getAttribute('src');

    await page.goto(`${app.url}/settings/updates`);
    await page.getByLabel(/passphrase/i).fill(keySetup.passphrase);
    await button('Unlock').click();
    await button('Check now').click();
    await heading('Version 0.0.5 of the browser client is ready').waitFor();
    await page.evaluate(() => Reflect.set(window, 'openedOnce', true));
    const before = await script();

    await button('Update browser client').click();
    await heading('Updated the browser client from 0.0.0 to 0.0.5').waitFor();
    await notice.waitFor();
    expect(await page.evaluate(() => Reflect.get(window, 'openedOnce'))).toBe(true);
    expect(await script()).toBe(before);

    await button('Reload').click();
    await page.waitForFunction(() => Reflect.get(window, 'openedOnce') === undefined);
    await heading('Updated the browser client from 0.0.0 to 0.0.5').waitFor();
    expect(await script()).toContain('/assets/0.0.5/');
    const asked = await page.waitForResponse((answer) => answer.url().endsWith('/version.json'), {
      timeout: 90_000,
    });
    expect((await asked.json()) as { version: string }).toMatchObject({ version: '0.0.5' });
    await page.waitForTimeout(1_000);
    expect(await notice.count()).toBe(0);
    expect(apiProcess()).toBe(api);
    expect(agentsOf(app.scratch).map((agent) => agent.pid)).toEqual(agents);
    expect(statusOf()).toBe('running');
  });
});
