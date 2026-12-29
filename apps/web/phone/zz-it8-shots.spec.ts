import { getClientUpdateRoute, type UiUpdateState } from '@rumo/contract';
import { expect, test } from '@playwright/test';

import { json } from '../test/fake-board.js';
import { updateJob, updateResult, updateState } from '../test/updates-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

const OUT = '/private/tmp/claude-502/s/251503723157/scratchpad/it8-shots';
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const LONG = 'Import the suppliers from the spreadsheet the accountant sends every second Friday';

class ShotWorld extends PhoneWorld {
  update: UiUpdateState = updateState();
  forbidden = false;
  silent = false;

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (path === getClientUpdateRoute.path) {
      return this.forbidden
        ? json(403, { error: { code: 'forbidden', message: 'only the owner' } })
        : json(200, this.update);
    }
    return super.answer(method, path, body);
  }
}

const checked = { at: ago(0.2), ok: true, reason: null, goodAt: ago(0.2) };
const base = (over: Partial<UiUpdateState>) =>
  updateState({ installed: '0.0.259', lastCheck: checked, ...over });
const newer = { server: '0.0.268', web: null };
const job = (over = {}) => updateJob({ from: '0.0.259', to: '0.0.268', queuedAt: ago(1), ...over });
const result = (over = {}) =>
  updateResult({ from: '0.0.259', to: '0.0.268', startedAt: ago(1.1), endedAt: ago(1), ...over });

interface Shot {
  name: string;
  update?: UiUpdateState;
  tasks?: boolean;
  forbidden?: boolean;
  hosted?: boolean;
  path?: string;
  press?: string;
  silent?: boolean;
  wait?: number;
}

const SHOTS: Shot[] = [
  { name: '01-latest', update: base({}) },
  { name: '02-ready-no-task', update: base({ latest: newer }) },
  { name: '03-ready-tasks', update: base({ latest: newer }), tasks: true },
  { name: '04-confirm-update-now', update: base({ latest: newer }), tasks: true, press: 'Update now' },
  { name: '05-queued', update: base({ latest: newer, job: job({ waitingFor: ['t1', 't2'] }) }), tasks: true },
  { name: '06-working', update: base({ latest: newer, job: job({ step: 'replacing', tasks: [{ id: 't1', state: null }, { id: 't2', state: null }] }) }), tasks: true },
  { name: '07-restarting-server-silent', update: base({ latest: newer, job: job({ step: 'stopping' }) }), silent: true },
  { name: '08-silent-four-minutes', update: base({ latest: newer, job: job({ step: 'stopping' }) }), silent: true, wait: 250_000 },
  { name: '09-not-installed', update: base({ latest: newer, result: result({ outcome: 'failed', reason: 'the checksum of the download does not match' }) }) },
  { name: '10-did-not-start', tasks: true, update: base({ latest: newer, result: result({ outcome: 'went-back', reason: 'the new version did not report that it started', tasks: [{ id: 't1', state: 'back' }, { id: 't2', state: 'back' }] }) }) },
  { name: '11-updated-missing-task', tasks: true, update: base({ installed: '0.0.268', canGoBack: '0.0.259', result: result({ tasks: [{ id: 't1', state: 'missing', reason: '"continua" is not allowed: grant it in Settings, Machines' }, { id: 't2', state: 'back' }, { id: 'gone-1234', state: 'moved-on' }] }) }) },
  { name: '12-confirm-go-back', update: base({ installed: '0.0.268', canGoBack: '0.0.259', result: result() }), press: 'Go back to 0.0.259' },
  { name: '13-blocked', update: base({ latest: newer, blocked: { code: 'translocated', message: 'move Rumo Server to the Applications folder and open it again', stops: 'all' } }) },
  { name: '14-check-failed', update: base({ lastCheck: { at: ago(0), ok: false, reason: 'offline', goodAt: ago(20) } }) },
  { name: '15-other-user', forbidden: true },
  { name: '16-hosted', hosted: true },
  { name: '17-shell-notice-failed', path: '/', update: base({ latest: newer, result: result({ outcome: 'went-back' }) }) },
  { name: '18-shell-notice-waited', path: '/', tasks: true, update: base({ latest: newer, job: job({ queuedAt: ago(25), waitingFor: ['t1'] }) }) },
];

for (const shot of SHOTS) {
  for (const width of [375, 768, 1280]) {
    test(`${shot.name} ${width} @desktop`, async ({ page }) => {
      const world = new ShotWorld();
      if (shot.hosted === true) world.features = world.features.filter((f) => f !== 'server-update');
      world.forbidden = shot.forbidden === true;
      world.update = shot.update ?? base({});
      world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
      if (shot.tasks === true) {
        await world.seed({ id: 't1', title: LONG, status: 'running' });
        await world.seed({ id: 't2', title: 'Fix the badge', status: 'running' });
      }
      await page.setViewportSize({ width, height: 900 });
      if (shot.wait !== undefined) await page.clock.install();
      await serve(page.context(), world);
      await page.route(/\/(api\/|healthz)/, async (route) => {
        if (world.silent) await route.abort();
        else await route.fallback();
      });
      await page.goto(shot.path ?? '/settings/updates');
      await unlock(page);
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForTimeout(800);
      if (shot.press !== undefined) {
        await page.getByRole('button', { name: shot.press }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
      }
      if (shot.silent === true) {
        world.silent = true;
        await expect(page.getByText('Rumo Server is updating.')).toBeVisible({ timeout: 20_000 });
      }
      if (shot.wait !== undefined) await page.clock.fastForward(shot.wait);
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await page.waitForTimeout(500);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        if (overflow > 0) console.log(`OVERFLOW ${shot.name} ${width} ${overflow}`);
        await page.screenshot({ path: `${OUT}/${shot.name}-${width}-${colorScheme}.png`, fullPage: true });
      }
    });
  }
}
