import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  agentsOf,
  keepResumedSessionsRunning,
  MACHINE,
  mentioning,
  missing,
  startApp,
  type RealApp,
  type StartOptions,
} from './real.js';
import { FAST_TIMINGS, readIfPresent, until, type Event } from './support.js';

// FAST_TIMINGS publishes a stop 2 s after the API is healthy; a loaded machine adds to that.
const DEADLINE_MS = 2000;
const LIMIT_MS = 10_000;

interface Restart {
  startedAt: string | null;
  endedAt: string | null;
  noted?: string[];
  tasks: { id: string; state: string }[];
}

interface Supervision {
  workerUp: boolean;
  workerStop: { reason: string } | null;
}

describe('a worker that cannot start, with the real binaries', { timeout: 300_000 }, () => {
  const apps: RealApp[] = [];

  beforeEach((context) => {
    if (missing !== undefined) context.skip(missing);
  });

  afterEach(() => {
    const started = apps.splice(0).reverse();
    // Both runs of the app share one folder, which the first to be disposed removes.
    const shared = started[0];
    if (shared === undefined) return;
    const agents = [
      ...agentsOf(shared.scratch),
      ...mentioning(join(shared.toolDir, 'resumed-session')),
    ];
    for (const agent of agents) spawnSync('/bin/kill', ['-9', `${agent.pid}`]);
    for (const app of started) app.dispose();
  });

  async function started(options: StartOptions): Promise<RealApp> {
    const app = await startApp(options);
    apps.push(app);
    return app;
  }

  it('[server-app-198] a task running at a quit runs again once the worker can read the Keychain, and the stop is said and recorded', async () => {
    const env = {
      RUMO_SUPERVISION_TIMINGS: `${FAST_TIMINGS},grace=5000`,
      RUMO_DESK_TIMINGS: 'look=500,tick=100',
    };
    const first = await started({ env });
    keepResumedSessionsRunning(first.toolDir);
    await first.enrol();
    const directory = join(first.scratch, 'work');
    mkdirSync(directory, { recursive: true });
    expect(first.board(['dirs', 'add', directory]).code).toBe(0);
    const made = first.board(
      ['schedule', '--json', '--title', 'card', '--auto-done', '#stub: sleep 300'],
      { cwd: directory },
    );
    expect(made.code, made.stderr).toBe(0);
    const id = (JSON.parse(made.stdout) as { id: string }).id;
    const statusOf = (app: RealApp): string | undefined => {
      const listed = app.board(['tasks', '--json']);
      if (listed.code !== 0) return undefined;
      return (JSON.parse(listed.stdout) as { id: string; status: string }[]).find(
        (task) => task.id === id,
      )?.status;
    };
    await until(() => statusOf(first) === 'running', 'the card running', 90);
    await until(() => agentsOf(first.scratch).length > 0, 'the stub claude process', 60);
    await first.quit();

    const restart = (): Restart | null | undefined => {
      const text = readIfPresent(join(first.root, 'updates/state.json'));
      return text === undefined ? undefined : (JSON.parse(text) as { restart: Restart }).restart;
    };
    expect(restart()).toMatchObject({ startedAt: null, endedAt: null, noted: [id] });

    const dialog = join(first.scratch, 'credentials.json.wait');
    writeFileSync(dialog, '');
    const logFile = join(first.root, 'logs/app.log');
    const before = readFileSync(logFile, 'utf8').length;
    const app = await started({ env, reuse: first });
    const events = app.session.events;
    const supervision = (): Supervision | undefined => {
      app.session.send('state');
      return app.stateLines().at(-1)?.['supervision'] as Supervision | undefined;
    };
    const alerts = (): Event[] => events.filter((event) => event['type'] === 'alert');

    await until(
      () => supervision()?.workerStop?.reason === 'keychain' && alerts().length > 0,
      'the stopped worker and its alert',
      LIMIT_MS / 1000,
    );
    const since = readFileSync(logFile, 'utf8').slice(before).split('\n');
    const at = (text: string): number =>
      Date.parse(since.find((line) => line.includes(text))?.split(' ')[0] ?? '');
    const took = at('worker stopped (keychain)') - at('api is healthy');
    expect(took).toBeGreaterThanOrEqual(DEADLINE_MS - 100);
    expect(took).toBeLessThan(LIMIT_MS);
    expect(alerts().at(-1)).toMatchObject({
      alert: 'show',
      title: 'The worker is stopped',
      body: expect.stringContaining('1 task waits for it.'),
    });
    expect(restart()).toMatchObject({ endedAt: null, noted: [id] });
    expect(restart()?.startedAt).not.toBeNull();

    let onBoard: unknown[] | undefined;
    // A loaded machine can miss the short probes of FAST_TIMINGS, and the API is then down for a moment.
    const readBoard = async (): Promise<unknown[] | undefined> => {
      try {
        const listed = await fetch(`${app.url}/api/client/machines/list?withStoppedWorkers=true`, {
          headers: { 'x-board-contract': '1' },
        });
        onBoard = ((await listed.json()) as { stoppedWorkers: unknown[] }).stoppedWorkers;
      } catch {
        onBoard = undefined;
      }
      return onBoard;
    };
    await until(async () => ((await readBoard())?.length ?? 0) > 0, 'the stop on the board');
    expect(onBoard).toEqual([{ name: MACHINE, reason: 'keychain', since: expect.any(String) }]);

    rmSync(dialog);

    await until(() => supervision()?.workerUp === true, 'the worker up', 30);
    await until(async () => (await readBoard())?.length === 0, 'the stop gone from the board');
    await until(() => statusOf(app) === 'running', 'the card running again', 90);
    await until(() => restart()?.endedAt !== null, 'the end of the restart', 90);
    expect(restart()?.tasks).toEqual([{ id, state: 'back' }]);
    await until(
      () =>
        agentsOf(app.scratch).length + mentioning(join(app.toolDir, 'resumed-session')).length > 0,
      'the resumed agent process',
      60,
    );
    expect(alerts().at(-1)).toMatchObject({ alert: 'withdraw' });
    expect(readFileSync(logFile, 'utf8')).toContain(`restart: back ${id}`);
  });
});
