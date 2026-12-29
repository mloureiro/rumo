import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentsOf, keySetup, missing, type RealApp } from './real.js';
import { until } from './support.js';
import {
  disposeApps,
  keepResumedSessionsRunning,
  startUpdatableApp,
  type Source,
} from './updates-support.js';

const skipped: string | undefined =
  process.platform === 'darwin' ? missing : 'only macOS replaces an app';

describe('the Updates page on a server that updates itself', { timeout: 420_000 }, () => {
  const apps: RealApp[] = [];
  const sources: Source[] = [];
  let browser: Browser | undefined;

  beforeEach((context) => {
    if (skipped !== undefined) context.skip(skipped);
  });

  afterEach(async () => {
    await browser?.close();
    browser = undefined;
    disposeApps(apps, sources);
  });

  it('[server-app-178] the page stays open through an update queued behind a task and through one forced, and shows the task that came back', async () => {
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
});
