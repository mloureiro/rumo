import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  constants,
  cpSync,
  createReadStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { RESOURCES_DIR } from '../scripts/layout.ts';
import { agentsOf, mentioning, startApp, type RealApp } from './real.js';
import { binary } from './support.js';

export const OLD = '0.0.0';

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

// A change of the bundle from before it is signed.
export type Change = (contents: string) => void;

export function makeApp(app: string, version: string, change?: Change): string {
  const contents = join(app, 'Contents');
  mkdirSync(join(contents, 'MacOS'), { recursive: true });
  cpSync(RESOURCES_DIR, join(contents, 'Resources/resources'), {
    recursive: true,
    mode: constants.COPYFILE_FICLONE,
    filter: (source) => !source.endsWith('update-key.pub'),
  });
  cpSync(binary as string, join(contents, 'MacOS/rumo-server'));
  writeFileSync(join(contents, 'Info.plist'), infoPlist(version));
  change?.(contents);
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' });
  return app;
}

// The app of this release reports good to the updater and is killed four seconds later.
export function diesAfterGoodReport(root: string): Change {
  return (contents) => {
    const api = join(contents, 'Resources/resources/api/rumo-api');
    renameSync(api, `${api}.real`);
    // Its own name stays in the process list, where the updater looks for a left API.
    writeFileSync(
      api,
      `#!/bin/bash
app=$PPID
report='${join(root, 'updates/started.json')}'
(
  while kill -0 "$app"; do
    if grep -q "\\"pid\\": $app," "$report" && grep -q '"api": true' "$report"; then
      sleep 4
      kill -9 "$app"
      break
    fi
    sleep 0.2
  done
) </dev/null >/dev/null 2>&1 &
exec -a "$0" "$0.real" "$@"
`,
    );
    chmodSync(api, 0o755);
  };
}

export interface Source {
  url: string;
  publish(version: string, change?: Change): void;
  // How often the releases were listed, which every check does once.
  listed(): number;
  close(): void;
}

export async function releaseSource(scratch: string): Promise<Source> {
  const releases = new Map<string, string>();
  let base = '';
  let listed = 0;
  const sha = (content: Buffer | string): string =>
    createHash('sha256').update(content).digest('hex');
  const publish = (version: string, change?: Change): void => {
    const folder = join(scratch, 'release', version);
    const app = makeApp(join(folder, 'app/Rumo Server.app'), version, change);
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
      listed += 1;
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
  return {
    url: `${base}/releases`,
    publish,
    listed: () => listed,
    close: () => server.close(),
  };
}

export interface UpdatableApp {
  readonly app: RealApp;
  readonly source: Source;
  readonly installed: string;
  readonly env: Record<string, string>;
}

export interface UpdatableOptions {
  readonly deskTimings?: string;
  readonly released?: boolean;
  // The journal of an install that an update already went through on.
  readonly updatedBefore?: boolean;
  readonly updateTimings?: string;
}

export async function startUpdatableApp(options: UpdatableOptions = {}): Promise<UpdatableApp> {
  let installed = '';
  let source: Source | undefined;
  const env: Record<string, string> = {
    RUMO_KEYCHAIN_PROMPTS: 'off',
    RUMO_DESK_TIMINGS:
      options.deskTimings ?? 'gap=0,poll=200,hold=1000,look=500,wait=20000,nudge=15000,tick=100',
    RUMO_UPDATE_TIMINGS:
      options.updateTimings ??
      'lock=60000,report=90000,busyLoad=1000000,steady=2000,start=60000,stop=60000,relaunch=90000,poll=200',
  };
  const app = await startApp({
    env,
    program: () => join(installed, 'Contents/MacOS/rumo-server'),
    prepare: async ({ root, scratch }) => {
      if (options.updatedBefore === true) {
        mkdirSync(join(root, 'updates'), { recursive: true });
        writeFileSync(join(root, 'updates/state.json'), JSON.stringify({ v: 1, installed: OLD }));
      }
      source = await releaseSource(scratch);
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
      if (options.released !== false) source.publish('0.0.1');
    },
  });
  return { app, source: source as Source, installed, env };
}

export function disposeApps(apps: RealApp[], sources: { close(): void }[]): void {
  for (const source of sources.splice(0)) source.close();
  for (const app of apps.splice(0).reverse()) {
    // The new version and the updater are not children of this process.
    const agents = [...agentsOf(app.scratch), ...mentioning(join(app.toolDir, 'resumed-session'))];
    for (const agent of agents) spawnSync('/bin/kill', ['-9', `${agent.pid}`]);
    app.dispose();
  }
}

// The released page carries its version in the built script, so a copy of the bundle gets it written in,
// under new names because a browser keeps an asset for ever.
function stampPage(site: string, version: string): void {
  const assets = join(site, 'assets');
  const own = join(assets, version);
  const names = readdirSync(assets);
  mkdirSync(own);
  let stamped = 0;
  for (const name of names) {
    const content = readFileSync(join(assets, name), 'utf8');
    stamped += content.split(`\`${OLD}\``).length - 1;
    writeFileSync(join(own, name), content.replaceAll(`\`${OLD}\``, `\`${version}\``));
  }
  if (stamped === 0) throw new Error(`the built page does not carry ${OLD}`);
  const index = join(site, 'index.html');
  writeFileSync(index, readFileSync(index, 'utf8').replaceAll('/assets/', `/assets/${version}/`));
}

export interface WebSource {
  url: string;
  // Releases the bundled browser client as `version`, with its page marked and one asset of its own.
  // `working` keeps a page that runs and was built as that version.
  publish(version: string, working?: boolean): void;
  close(): void;
}

export async function webReleaseSource(scratch: string): Promise<WebSource> {
  const releases = new Map<string, string>();
  const names = ['rumo-web.zip', 'release.json', 'SHA256SUMS'];
  let base = '';
  const sha = (content: Buffer | string): string =>
    createHash('sha256').update(content).digest('hex');
  const publish = (version: string, working = false): void => {
    const folder = join(scratch, 'web-release', version);
    const site = join(folder, 'site');
    cpSync(join(RESOURCES_DIR, 'web'), site, { recursive: true });
    const stamp = JSON.parse(readFileSync(join(site, 'version.json'), 'utf8')) as {
      contract: number;
      contractVersion: string;
    };
    writeFileSync(join(site, 'version.json'), JSON.stringify({ ...stamp, version }));
    if (working) stampPage(site, version);
    else writeFileSync(join(site, 'index.html'), `<html>browser client ${version}</html>`);
    writeFileSync(join(site, 'assets', `marker-${version}.js`), version);
    const archive = join(folder, 'rumo-web.zip');
    execFileSync('/usr/bin/zip', ['-qr', archive, '.'], { cwd: site });
    const manifest = JSON.stringify({
      part: 'web',
      version,
      commit: 'test',
      contract: stamp.contract,
      contractVersion: stamp.contractVersion,
      schemaVersion: null,
    });
    writeFileSync(join(folder, 'release.json'), manifest);
    writeFileSync(
      join(folder, 'SHA256SUMS'),
      `${sha(readFileSync(archive))}  rumo-web.zip\n${sha(manifest)}  release.json\n`,
    );
    releases.set(version, folder);
  };
  const server: Server = createServer((request, response) => {
    const [, first = '', name = ''] = (request.url ?? '').split('?')[0]?.split('/') ?? [];
    if (first === 'releases') {
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify(
          [...releases.keys()].map((version) => ({
            tag_name: `web-v${version}`,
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
    createReadStream(join(folder, name)).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`;
  return { url: `${base}/releases`, publish, close: () => server.close() };
}
