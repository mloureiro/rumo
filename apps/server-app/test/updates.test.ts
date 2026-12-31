import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  agentsOf,
  keepResumedSessionsRunning,
  missing,
  startApp,
  type RealApp,
  type StartOptions,
} from './real.js';
import { binary, environment, readIfPresent, until } from './support.js';
import {
  diesAfterGoodReport,
  disposeApps,
  OLD,
  startUpdatableApp,
  webReleaseSource,
  type Source,
  type WebSource,
} from './updates-support.js';

const skipped: string | undefined =
  process.platform === 'darwin' ? missing : 'only macOS replaces an app';

interface Journal {
  job: { step: string } | null;
  result: {
    outcome: string;
    to: string;
    reason?: string;
    back?: boolean;
    tasks: { id: string; state: string }[];
  } | null;
}

describe('an update of the server with the real binaries', { timeout: 420_000 }, () => {
  const apps: RealApp[] = [];
  const sources: (Source | WebSource)[] = [];

  beforeEach((context) => {
    if (skipped !== undefined) context.skip(skipped);
  });

  afterEach(() => disposeApps(apps, sources));

  async function started(options: StartOptions = {}): Promise<RealApp> {
    const app = await startApp(options);
    apps.push(app);
    return app;
  }

  it('[server-app-169] a damaged journal leaves a server that starts and can be asked about updates', async () => {
    const app = await started({
      prepare: async ({ root }) => {
        mkdirSync(join(root, 'updates'), { recursive: true });
        writeFileSync(join(root, 'updates/state.json'), '{"v":1,"job":{"kind":"ser');
      },
    });

    const asked = spawnSync(binary as string, ['update', 'status'], {
      encoding: 'utf8',
      env: environment(app.root),
    });

    expect(asked.status, asked.stderr).toBe(0);
    expect(asked.stdout).toContain(`installed: ${OLD}`);
    expect((await fetch(`${app.url}/healthz`)).ok).toBe(true);
  });

  it('[server-app-170] an update queued behind a task replaces the app when it ends, and one forced brings its task back', async () => {
    const { app, source, installed, env } = await startUpdatableApp();
    apps.push(app);
    sources.push(source);
    // Not spawnSync: the release source answers from this process.
    const update = (...args: string[]): Promise<string> =>
      new Promise((resolve) => {
        execFile(
          binary as string,
          ['update', ...args],
          { encoding: 'utf8', env: environment(app.root, env), timeout: 60_000 },
          (error, stdout, stderr) => resolve(error === null ? stdout : `refused: ${stderr}`),
        );
      });
    const journal = (): Journal | undefined => {
      const text = readIfPresent(join(app.root, 'updates/state.json'));
      return text === undefined ? undefined : (JSON.parse(text) as Journal);
    };
    const log = (): string =>
      [
        join(app.root, 'logs/app.log'),
        join(app.root, 'logs/updater.log'),
        join(app.scratch, 'headless.log'),
      ]
        .map((file) => (readIfPresent(file) ?? '').slice(-3000))
        .join('\n');
    const versionOnDisk = (): string =>
      execFileSync(
        '/usr/bin/plutil',
        [
          '-extract',
          'CFBundleShortVersionString',
          'raw',
          '-o',
          '-',
          join(installed, 'Contents/Info.plist'),
        ],
        { encoding: 'utf8' },
      ).trim();
    const statusOf = (id: string): string | undefined => {
      const listed = app.board(['tasks', '--json']);
      if (listed.code !== 0) return undefined;
      return (JSON.parse(listed.stdout) as { id: string; status: string }[]).find(
        (task) => task.id === id,
      )?.status;
    };
    const updatedTo = async (version: string): Promise<void> => {
      await until(
        () => {
          const now = journal();
          return now?.job === null && now.result?.to === version;
        },
        `the update to ${version}`,
        180,
      ).catch((error: unknown) => {
        throw new Error(`${String(error)}\n${JSON.stringify(journal())}\n${log()}`);
      });
      expect(journal()?.result?.outcome, `${journal()?.result?.reason}\n${log()}`).toBe('updated');
      expect(versionOnDisk()).toBe(version);
    };

    keepResumedSessionsRunning(app.toolDir);
    await app.enrol();
    const directory = join(app.scratch, 'work');
    mkdirSync(directory, { recursive: true });
    expect(app.board(['dirs', 'add', directory]).code).toBe(0);
    const card = async (seconds: number): Promise<string> => {
      const made = app.board(
        ['schedule', '--json', '--title', 'card', '--auto-done', `#stub: sleep ${seconds}`],
        { cwd: directory },
      );
      expect(made.code, made.stderr).toBe(0);
      const id = (JSON.parse(made.stdout) as { id: string }).id;
      await until(() => statusOf(id) === 'running', 'the card running', 90);
      await until(() => agentsOf(app.scratch).length > 0, 'the stub claude process', 60);
      return id;
    };

    const first = await card(25);
    expect(await update('when-idle'), log()).toContain('update to 0.0.1');
    await until(
      async () => (await update('status')).includes(`waiting for: ${first}`),
      'the wait',
      90,
    );
    expect(versionOnDisk()).toBe(OLD);
    expect(statusOf(first)).toBe('running');

    await updatedTo('0.0.1');
    expect(['needs-me', 'done'], 'the run ended on its own').toContain(statusOf(first));
    expect(journal()?.result?.tasks).toEqual([]);

    source.publish('0.0.2');
    const second = await card(300);
    expect(await update('now'), log()).toContain('update to 0.0.2');

    await updatedTo('0.0.2');
    const notes = (
      JSON.parse(app.board(['show', second, '--json']).stdout) as { notes: { text: string }[] }
    ).notes.map((note) => note.text);
    const paused = notes.findIndex((text) => text.includes('paused because the machine shut down'));
    expect(paused, notes.join('\n')).toBeGreaterThan(-1);
    expect(notes.slice(paused), 'it started again').toContain('Started in the general lane.');
    expect(journal()?.result?.tasks).toEqual([{ id: second, state: 'back' }]);
    expect(await update('status')).toContain('last update: 0.0.1 to 0.0.2, updated');

    expect(await update('back'), log()).toContain('update to 0.0.1');

    await updatedTo('0.0.1');
    expect(journal()?.result?.back).toBe(true);
    expect(journal()?.result?.tasks).toEqual([{ id: second, state: 'back' }]);
  });

  it('[server-app-230] turned on, nothing is installed before a first update by hand; after it a release is installed when the task ends with nobody asking, and none once it is off', async () => {
    const { app, source, installed, env } = await startUpdatableApp({
      released: false,
      deskTimings: 'first=1000,every=2000,spread=0,gap=0,poll=200,hold=1000,look=500,tick=100',
    });
    apps.push(app);
    sources.push(source);
    const update = (...args: string[]): Promise<string> =>
      new Promise((resolve) => {
        execFile(
          binary as string,
          ['update', ...args],
          { encoding: 'utf8', env: environment(app.root, env), timeout: 60_000 },
          (error, stdout, stderr) => resolve(error === null ? stdout : `refused: ${stderr}`),
        );
      });
    const journal = (): (Journal & { job: { by?: string; to?: string } | null }) | undefined => {
      const text = readIfPresent(join(app.root, 'updates/state.json'));
      return text === undefined ? undefined : (JSON.parse(text) as Journal);
    };
    const statusOf = (id: string): string | undefined => {
      const listed = app.board(['tasks', '--json']);
      if (listed.code !== 0) return undefined;
      return (JSON.parse(listed.stdout) as { id: string; status: string }[]).find(
        (task) => task.id === id,
      )?.status;
    };
    const versionOnDisk = (): string =>
      execFileSync(
        '/usr/bin/plutil',
        [
          '-extract',
          'CFBundleShortVersionString',
          'raw',
          '-o',
          '-',
          join(installed, 'Contents/Info.plist'),
        ],
        { encoding: 'utf8' },
      ).trim();

    keepResumedSessionsRunning(app.toolDir);
    await app.enrol();
    const directory = join(app.scratch, 'work');
    mkdirSync(directory, { recursive: true });
    expect(app.board(['dirs', 'add', directory]).code).toBe(0);
    const installedTo = (version: string): Promise<void> =>
      until(
        () => journal()?.job === null && journal()?.result?.to === version,
        `the update to ${version}`,
        180,
      );

    expect(await update('status')).toContain('updates by itself: off');
    expect(await update('auto', 'on')).toContain('updates by itself: on');
    source.publish('0.0.1');
    await until(async () => (await update('status')).includes('newer version: 0.0.1'), '0.0.1', 60);
    // Several checks, at one every two seconds.
    await new Promise((resolve) => setTimeout(resolve, 8_000));
    expect(journal()?.job).toBeNull();
    expect(versionOnDisk()).toBe(OLD);
    expect(await update('status')).toContain('blocked: this server does not update by itself');

    expect(await update('now')).toContain('update to 0.0.1');
    await installedTo('0.0.1');
    expect(journal()?.result?.outcome, journal()?.result?.reason).toBe('updated');

    const made = app.board(
      ['schedule', '--json', '--title', 'card', '--auto-done', '#stub: sleep 30'],
      { cwd: directory },
    );
    expect(made.code, made.stderr).toBe(0);
    const id = (JSON.parse(made.stdout) as { id: string }).id;
    await until(() => statusOf(id) === 'running', 'the card running', 90);

    const released = Date.now();
    source.publish('0.0.2');

    await until(() => journal()?.job?.by === 'auto', 'the job made by itself', 90);
    expect(statusOf(id)).toBe('running');
    expect(versionOnDisk()).toBe('0.0.1');
    await installedTo('0.0.2');
    const took = Date.now() - released;
    expect(journal()?.result?.outcome, journal()?.result?.reason).toBe('updated');
    expect(versionOnDisk()).toBe('0.0.2');
    expect(journal()?.result?.tasks).toEqual([]);
    expect(['needs-me', 'done'], 'the run ended on its own').toContain(statusOf(id));

    await until(
      async () => (await update('auto', 'off')).includes('updates by itself: off'),
      'the switch off',
      60,
    );
    source.publish('0.0.3');
    await until(async () => (await update('status')).includes('newer version: 0.0.3'), '0.0.3', 60);
    await new Promise((resolve) => setTimeout(resolve, took));
    expect(journal()?.job).toBeNull();
    expect(versionOnDisk()).toBe('0.0.2');
  });

  it('[server-app-251] a release that starts and dies goes back by itself, a newer one then waits for the owner, and his update ends the wait', async () => {
    const { app, source, installed, env } = await startUpdatableApp({
      released: false,
      updatedBefore: true,
      deskTimings: 'first=1000,every=2000,spread=0,gap=0,poll=200,hold=1000,look=500,tick=100',
      updateTimings:
        'lock=60000,report=60000,busyLoad=1000000,steady=10000,start=60000,stop=60000,relaunch=90000,poll=200',
    });
    apps.push(app);
    sources.push(source);
    const update = (...args: string[]): Promise<string> =>
      new Promise((resolve) => {
        execFile(
          binary as string,
          ['update', ...args],
          { encoding: 'utf8', env: environment(app.root, env), timeout: 60_000 },
          (error, stdout, stderr) => resolve(error === null ? stdout : `refused: ${stderr}`),
        );
      });
    const journal = (): Journal | undefined => {
      const text = readIfPresent(join(app.root, 'updates/state.json'));
      return text === undefined ? undefined : (JSON.parse(text) as Journal);
    };
    const log = (): string =>
      [join(app.root, 'logs/updater.log'), join(app.scratch, 'headless.log')]
        .map((file) => (readIfPresent(file) ?? '').slice(-3000))
        .join('\n');
    const versionOnDisk = (): string =>
      execFileSync(
        '/usr/bin/plutil',
        [
          '-extract',
          'CFBundleShortVersionString',
          'raw',
          '-o',
          '-',
          join(installed, 'Contents/Info.plist'),
        ],
        { encoding: 'utf8' },
      ).trim();
    const endedAt = async (version: string): Promise<Journal['result']> => {
      await until(
        () => journal()?.job === null && journal()?.result?.to === version,
        `the update to ${version}`,
        240,
      ).catch((error: unknown) => {
        throw new Error(`${String(error)}\n${JSON.stringify(journal())}\n${log()}`);
      });
      return journal()?.result ?? null;
    };

    expect(await update('auto', 'on')).toContain('updates by itself: on');
    source.publish('0.0.1', diesAfterGoodReport(app.root));

    const failed = await endedAt('0.0.1');
    expect(failed?.outcome, `${failed?.reason}\n${log()}`).toBe('went-back');
    expect(failed?.reason).toBe('version 0.0.1 started but did not stay up');
    expect(versionOnDisk()).toBe(OLD);
    await until(
      () =>
        fetch(`${app.url}/healthz`).then(
          (answer) => answer.ok,
          () => false,
        ),
      'the old version answering',
      90,
    );
    expect(await update('status')).toContain(`installed: ${OLD}`);

    source.publish('0.0.2');
    await until(async () => (await update('status')).includes('newer version: 0.0.2'), '0.0.2', 60);
    const listed = source.listed();
    await until(() => source.listed() >= listed + 3, 'three more checks', 60);
    expect(journal()?.job).toBeNull();
    expect(journal()?.result?.to).toBe('0.0.1');
    expect(versionOnDisk()).toBe(OLD);
    expect(await update('status')).toContain(
      'blocked: version 0.0.1 did not work, so no newer version is installed by itself. Update once by hand, or turn this off and on again',
    );

    expect(await update('now'), log()).toContain('update to 0.0.2');
    const updated = await endedAt('0.0.2');
    expect(updated?.outcome, `${updated?.reason}\n${log()}`).toBe('updated');
    expect(versionOnDisk()).toBe('0.0.2');
    await until(
      async () => (await update('status')).includes('installed: 0.0.2'),
      'the new version answering',
      90,
    );
    const after = await update('status');
    expect(after).toContain('updates by itself: on');
    expect(after).not.toContain('blocked:');
  });

  it('[server-app-220] a newer browser client is put in place while a task runs, and no request, task or API process is lost', async () => {
    let source: WebSource | undefined;
    const env: Record<string, string> = {
      RUMO_KEYCHAIN_PROMPTS: 'off',
      RUMO_DESK_TIMINGS: 'gap=0,poll=200,tick=100',
    };
    const app = await started({
      env,
      prepare: async ({ scratch }) => {
        source = await webReleaseSource(scratch);
        sources.push(source);
        source.publish('0.0.5');
        env['RUMO_RELEASES_URL'] = source.url;
      },
    });
    const update = (...args: string[]): Promise<string> =>
      new Promise((resolve) => {
        execFile(
          binary as string,
          ['update', ...args],
          { encoding: 'utf8', env: environment(app.root, env), timeout: 60_000 },
          (error, stdout, stderr) => resolve(error === null ? stdout : `refused: ${stderr}`),
        );
      });
    const apiProcess = (): string => readFileSync(join(app.root, 'run/api.pid'), 'utf8');
    const statusOf = (id: string): string | undefined => {
      const listed = app.board(['tasks', '--json']);
      if (listed.code !== 0) return undefined;
      return (JSON.parse(listed.stdout) as { id: string; status: string }[]).find(
        (task) => task.id === id,
      )?.status;
    };
    const page = async (): Promise<string> => (await fetch(`${app.url}/`)).text();

    keepResumedSessionsRunning(app.toolDir);
    await app.enrol();
    const directory = join(app.scratch, 'work');
    mkdirSync(directory, { recursive: true });
    expect(app.board(['dirs', 'add', directory]).code).toBe(0);
    const made = app.board(
      ['schedule', '--json', '--title', 'card', '--auto-done', '#stub: sleep 300'],
      { cwd: directory },
    );
    expect(made.code, made.stderr).toBe(0);
    const id = (JSON.parse(made.stdout) as { id: string }).id;
    await until(() => statusOf(id) === 'running', 'the card running', 90);
    await until(() => agentsOf(app.scratch).length > 0, 'the stub claude process', 60);
    const agents = agentsOf(app.scratch).map((agent) => agent.pid);
    const api = apiProcess();
    const before = await page();
    const oldAsset = /\/assets\/[\w.-]+\.js/.exec(before)?.[0];
    expect(oldAsset, before).toBeDefined();

    const failed: string[] = [];
    let answered = 0;
    let updating = true;
    const ask = async (path: string): Promise<void> => {
      while (updating) {
        const answer = await fetch(`${app.url}${path}`);
        await answer.arrayBuffer();
        answered += 1;
        if (answer.status !== 200) failed.push(`${path} ${answer.status}`);
      }
    };
    const steady = ['/', oldAsset as string, '/version.json', '/healthz'].map(ask);

    expect(await update('now')).toContain('browser client update to 0.0.5');
    await until(async () => (await page()).includes('browser client 0.0.5'), 'the new page', 90);
    updating = false;
    await Promise.all(steady);

    expect(failed).toEqual([]);
    expect(answered).toBeGreaterThan(0);
    expect(apiProcess()).toBe(api);
    expect(agentsOf(app.scratch).map((agent) => agent.pid)).toEqual(agents);
    expect(statusOf(id)).toBe('running');
    expect(await (await fetch(`${app.url}/assets/marker-0.0.5.js`)).text()).toBe('0.0.5');
    expect((await fetch(`${app.url}${oldAsset}`)).status).toBe(200);
    const status = await update('status');
    expect(status).toContain('browser client: 0.0.5');
    expect(status).toContain(`last update: browser client ${OLD} to 0.0.5, updated`);
    expect(status).not.toContain('tasks:');

    expect(await update('back')).toContain(`browser client: ${OLD}`);
    expect(await page()).toBe(before);
    expect(apiProcess()).toBe(api);
  });
});
