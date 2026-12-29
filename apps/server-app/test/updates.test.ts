import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  constants,
  cpSync,
  createReadStream,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RESOURCES_DIR } from '../scripts/layout.ts';
import {
  agentsOf,
  mentioning,
  missing,
  startApp,
  type RealApp,
  type StartOptions,
} from './real.js';
import { binary, environment, readIfPresent, until } from './support.js';

const OLD = '0.0.0';
const skipped: string | undefined =
  process.platform === 'darwin' ? missing : 'only macOS replaces an app';

function infoPlist(version: string): string {
  const entries = {
    CFBundleExecutable: 'rumo-server',
    CFBundleIdentifier: 'dev.mloureiro.rumo-server',
    CFBundleName: 'Rumo Server',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
  };
  const body = Object.entries(entries)
    .map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${body}</dict></plist>\n`;
}

// The stand-in ends a resumed session at once. This one stays, as a session at work does.
function keepResumedSessionsRunning(toolDir: string): void {
  const claude = join(toolDir, 'claude');
  const resumed = join(toolDir, 'resumed-session.mjs');
  writeFileSync(resumed, 'setInterval(() => undefined, 1000);\n');
  writeFileSync(
    claude,
    readFileSync(claude, 'utf8').replace(
      'exec ',
      `case " $* " in *" --resume "*) exec "${process.execPath}" "${resumed}" "$@" ;; esac\nexec `,
    ),
  );
}

function makeApp(app: string, version: string): string {
  const contents = join(app, 'Contents');
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  cpSync(RESOURCES_DIR, join(contents, 'Resources/resources'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    filter: (source) => !source.endsWith('update-key.pub'),
  });
  cpSync(binary as string, join(contents, 'MacOS/rumo-server'));
  writeFileSync(join(contents, 'Info.plist'), infoPlist(version));
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' });
  return app;
}

interface Source {
  url: string;
  publish(version: string): void;
  close(): void;
}

async function releaseSource(scratch: string): Promise<Source> {
  const releases = new Map<string, string>();
  let base = '';
  const sha = (content: Buffer | string): string =>
    createHash('sha256').update(content).digest('hex');
  const publish = (version: string): void => {
    const folder = join(scratch, 'release', version);
    const app = makeApp(join(folder, 'app/Rumo Server.app'), version);
    const archive = join(folder, 'rumo-server-app.zip');
    execFileSync('/usr/bin/ditto', [
      '-c',
      '-k',
      '--keepParent',
      '--zlibCompressionLevel',
      '1',
      app,
      archive,
    ]);
    const manifest = JSON.stringify({
      part: 'server-app',
      version,
      commit: 'test',
      contract: 1,
      contractVersion: '1.0.0',
      schemaVersion: readFileSync(join(RESOURCES_DIR, 'api/schema-version'), 'utf8').trim(),
    });
    writeFileSync(join(folder, 'release.json'), manifest);
    writeFileSync(
      join(folder, 'SHA256SUMS'),
      `${sha(readFileSync(archive))}  rumo-server-app.zip\n${sha(manifest)}  release.json\n`,
    );
    releases.set(version, folder);
  };
  const names = ['rumo-server-app.zip', 'release.json', 'SHA256SUMS'];
  const server: Server = createServer((request, response) => {
    const [, first = '', name = ''] = (request.url ?? '').split('?')[0]?.split('/') ?? [];
    if (first === 'releases') {
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify(
          [...releases.keys()].map((version) => ({
            tag_name: `server-app-v${version}`,
            assets: names.map((asset) => ({
              name: asset,
              browser_download_url: `${base}/${version}/${asset}`,
            })),
          })),
        ),
      );
      return;
    }
    const folder = releases.get(first);
    if (folder === undefined || !names.includes(name)) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('content-length', statSync(join(folder, name)).size);
    createReadStream(join(folder, name)).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;
  return { url: `${base}/releases`, publish, close: () => server.close() };
}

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
  const sources: Source[] = [];

  beforeEach((context) => {
    if (skipped !== undefined) context.skip(skipped);
  });

  afterEach(() => {
    for (const source of sources.splice(0)) source.close();
    for (const app of apps.splice(0).reverse()) {
      // The new version and the updater are not children of this process.
      const agents = [
        ...agentsOf(app.scratch),
        ...mentioning(join(app.toolDir, 'resumed-session')),
      ];
      for (const agent of agents) spawnSync('/bin/kill', ['-9', `${agent.pid}`]);
      app.dispose();
    }
  });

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
    let installed = '';
    let source: Source | undefined;
    const env: Record<string, string> = {
      RUMO_KEYCHAIN_PROMPTS: 'off',
      RUMO_DESK_TIMINGS: 'gap=0,poll=200,hold=1000,look=500,wait=20000,nudge=15000,tick=100',
      RUMO_UPDATE_TIMINGS: 'lock=60000,report=90000,start=60000,stop=60000,relaunch=90000,poll=200',
    };
    const app = await started({
      env,
      program: () => join(installed, 'Contents/MacOS/rumo-server'),
      prepare: async ({ scratch }) => {
        source = await releaseSource(scratch);
        sources.push(source);
        installed = makeApp(join(scratch, 'apps/Rumo Server Copy.app'), OLD);
        const opener = join(scratch, 'open.sh');
        const fifo = join(scratch, 'fifo');
        execFileSync('/usr/bin/mkfifo', [fifo]);
        // Stands in for `open`: the app of the bundle, headless, reporting the version of the bundle.
        writeFileSync(
          opener,
          `#!/bin/sh
while [ $# -gt 1 ]; do [ "$1" = --env ] && export "$2" && shift; shift; done
RUMO_APP_VERSION=$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist")
export RUMO_APP_VERSION
"$1/Contents/MacOS/rumo-server" --headless <> '${fifo}' >> '${join(scratch, 'headless.log')}' 2>&1 &
`,
        );
        chmodSync(opener, 0o755);
        env['RUMO_OPEN_PROGRAM'] = opener;
        env['RUMO_RELEASES_URL'] = source.url;
        source.publish('0.0.1');
      },
    });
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

    (source as Source).publish('0.0.2');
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
});
