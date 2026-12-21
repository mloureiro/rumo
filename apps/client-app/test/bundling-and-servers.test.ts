import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import 'fake-indexeddb/auto';
import { BLANK_NAME_MESSAGE, addressProblemMessage, serverNamespace } from '@rumo/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { assembleFrontend } from '../scripts/assemble.js';
import { createBridge } from '../src/bridge/bridge.js';
import { mountList } from '../src/native/list/page.js';
import { bytes, installInternals, readAll } from './fake-native.js';

const shell = (...parts: string[]): string =>
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src-tauri', ...parts);

const json = async (...parts: string[]): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(shell(...parts), 'utf8')) as Record<string, unknown>;

async function filesUnder(root: string, relative = ''): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    const next = path.join(relative, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(root, next)));
    else found.push(next);
  }
  return found.sort();
}

const WEB_FILES: Record<string, string> = {
  'index.html':
    '<!doctype html><title>web</title><script type="module" src="/assets/app.js"></script>',
  'assets/app.js': 'console.log("web");\n',
  'assets/app.css': 'body{color:red}\n',
  'version.json': '{"version":"0.0.0","contract":1}\n',
};

const scratch: string[] = [];

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function temporary(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'client-app-'));
  scratch.push(dir);
  return dir;
}

const BRIDGE_MEMBERS = [
  'addServer',
  'handoffFinish',
  'kind',
  'listServers',
  'notify',
  'openLink',
  'pair',
  'removeServer',
  'renameServer',
  'reportTab',
  'serverFetch',
  'signOut',
];

describe('bundling', () => {
  it('[client-app-001] the assembled frontend holds the web build unchanged plus the native pages', async () => {
    const root = await temporary();
    const webDist = path.join(root, 'web');
    const outDir = path.join(root, 'out');
    for (const [name, contents] of Object.entries(WEB_FILES)) {
      await mkdir(path.dirname(path.join(webDist, name)), { recursive: true });
      await writeFile(path.join(webDist, name), contents);
    }
    await assembleFrontend({ webDist, outDir });

    for (const [name, contents] of Object.entries(WEB_FILES)) {
      expect(await readFile(path.join(outDir, name), 'utf8')).toBe(contents);
    }
    const added = (await filesUnder(outDir)).filter((name) => !(name in WEB_FILES));
    expect(added).toContain(path.join('_native', 'list.html'));
    expect(added).toContain(path.join('_native', 'tabbar.html'));
    expect(added).toContain(path.join('_native', 'menu.html'));
    expect(added.every((name) => name.startsWith('_native'))).toBe(true);
    const page = await readFile(path.join(outDir, '_native', 'list.html'), 'utf8');
    expect(page).not.toMatch(/(?:src|href)="https?:/);
  });

  it('[client-app-001] assembling fails when the web build is missing', async () => {
    const root = await temporary();
    await expect(
      assembleFrontend({ webDist: path.join(root, 'nothing'), outDir: path.join(root, 'out') }),
    ).rejects.toThrow(/version\.json is missing/);
  });

  it('[client-app-001] the app config loads no remote page and its CSP connects only to IPC', async () => {
    const config = await json('tauri.conf.json');
    const app = config.app as {
      windows: unknown[];
      withGlobalTauri: boolean;
      security: { csp: string };
    };
    const build = config.build as Record<string, string>;
    expect(app.windows).toEqual([]);
    expect(app.withGlobalTauri).toBe(false);
    expect(build.devUrl).toBeUndefined();
    expect(build.frontendDist).toBe('../dist');

    const directives = Object.fromEntries(
      app.security.csp.split(';').map((directive) => {
        const [name = '', ...sources] = directive.trim().split(/\s+/);
        return [name, sources];
      }),
    ) as Record<string, string[]>;
    expect(directives['connect-src']).toEqual(['ipc:', 'http://ipc.localhost']);
    for (const [name, sources] of Object.entries(directives)) {
      expect(
        sources.filter((source) => /^https?:\/\//.test(source) && name !== 'connect-src'),
        name,
      ).toEqual([]);
    }

    const sources = await Promise.all(
      (await readdir(shell('src'), { recursive: true }))
        .filter((name) => name.endsWith('.rs'))
        .map((name) => readFile(shell('src', name), 'utf8')),
    );
    expect(sources.join('\n')).not.toContain('WebviewUrl::External');
  });
});

describe('bridge', () => {
  it('[client-app-002] the bridge exposes exactly the RumoBridge members and cannot be replaced', async () => {
    installInternals(() => undefined);
    await import('../src/bridge/install.js');
    const bridge = window.rumoBridge;
    expect(bridge).toBeDefined();
    expect(Object.keys(bridge ?? {}).sort()).toEqual(BRIDGE_MEMBERS);
    expect(bridge?.kind).toBe('client-app');
    expect(Object.isFrozen(bridge)).toBe(true);

    expect(() => {
      Object.defineProperty(window, 'rumoBridge', { value: {} });
    }).toThrow();
    expect(() => {
      (window as { rumoBridge?: unknown }).rumoBridge = {};
    }).toThrow();
    expect(Reflect.deleteProperty(window, 'rumoBridge')).toBe(false);
    expect(window.rumoBridge).toBe(bridge);
    expect(() => {
      (bridge as unknown as { serverFetch: unknown }).serverFetch = () => undefined;
    }).toThrow();
  });

  it('[client-app-002] every bridge member calls its own native command', async () => {
    const internals = installInternals((command) => {
      if (command === 'list_servers') return [];
      if (command === 'page_add_server') return null;
      if (command === 'page_remove_server') return true;
      return undefined;
    });
    const bridge = createBridge();
    await bridge.pair('s', 'code', 'label');
    await bridge.signOut('s');
    await bridge.notify({ serverId: 's', taskId: 't', title: 'x' });
    await bridge.openLink('https://example.test/');
    await bridge.reportTab({ path: '/', title: 'T' });
    await bridge.listServers();
    await bridge.addServer({ name: 'n', address: 'a' });
    await bridge.removeServer('s');
    await bridge.renameServer('s', 'n');
    expect(internals.invoke.mock.calls.map(([command]) => command)).toEqual([
      'pair',
      'sign_out',
      'notify',
      'open_link',
      'report_tab',
      'list_servers',
      'page_add_server',
      'page_remove_server',
      'rename_server',
    ]);
    expect(internals.invoke).toHaveBeenCalledWith('page_add_server', { name: 'n', address: 'a' });
  });

  it('[client-app-002] page webviews are granted only the bridge commands', async () => {
    const manifest = await readFile(shell('build.rs'), 'utf8');
    const declared = [...manifest.matchAll(/^\s+"([a-z_]+)",$/gm)].map((match) => match[1]);
    const permission = (command: string): string => `allow-${command.replaceAll('_', '-')}`;
    const page = await json('capabilities', 'page.json');
    const granted = page.permissions as string[];

    const bridgeCommands = [
      'server_fetch',
      'server_fetch_cancel',
      'handoff_finish',
      'pair',
      'sign_out',
      'notify',
      'open_link',
      'report_tab',
      'list_servers',
      'page_add_server',
      'page_remove_server',
      'rename_server',
    ];
    expect([...granted].sort()).toEqual(bridgeCommands.map(permission).sort());
    for (const command of bridgeCommands) expect(declared).toContain(command);
    expect(granted.some((name) => name.startsWith('core:'))).toBe(false);

    const own = ['list_add_server', 'list_remove_server', 'open_server', 'open_all_servers'];
    for (const command of own) expect(granted).not.toContain(permission(command));

    for (const name of ['page', 'list', 'tabbar', 'tab', 'menu']) {
      const capability = await json('capabilities', `${name}.json`);
      expect(capability.windows, name).toBeUndefined();
      expect(capability.remote, name).toBeUndefined();
    }
    expect(page.webviews).toEqual(['tab-*', 'all-servers']);
    const list = await json('capabilities', 'list.json');
    expect(list.webviews).toEqual(['list']);
    expect(list.permissions).not.toContain(permission('server_fetch'));
    expect(list.permissions).toContain(permission('list_unreachable'));
    for (const command of ['list_add_draft', 'list_save_add_draft']) {
      expect(declared).toContain(command);
      expect(list.permissions, command).toContain(permission(command));
      expect(granted, command).not.toContain(permission(command));
    }
    const tab = await json('capabilities', 'tab.json');
    expect(tab.webviews).toEqual(['tab-*']);
    expect([...(tab.permissions as string[])].sort()).toEqual(
      ['tab_navigate', 'tab_title', 'tab_cycle', 'tab_focused', 'page_heartbeat']
        .map(permission)
        .sort(),
    );
    const tabbar = await json('capabilities', 'tabbar.json');
    expect(tabbar.webviews).toEqual(['tabbar-*']);
    expect(tabbar.permissions).not.toContain(permission('server_fetch'));
    expect(tabbar.permissions).toContain(permission('tabbar_banner'));
    expect(tabbar.permissions).toContain(permission('menu_open'));
    for (const command of [
      'tab_open',
      'tab_new_task',
      'menu_context',
      'menu_ready',
      'menu_close',
    ]) {
      expect(tabbar.permissions, command).not.toContain(permission(command));
    }
    expect(tabbar.permissions).not.toContain(permission('page_heartbeat'));
    for (const command of ['list_add_draft', 'list_save_add_draft']) {
      expect(tabbar.permissions, command).not.toContain(permission(command));
    }
    expect(tabbar.permissions).not.toContain(permission('tab_navigate'));
    expect(tabbar.permissions).not.toContain(permission('tab_focused'));
    const menu = await json('capabilities', 'menu.json');
    expect(menu.webviews).toEqual(['menu-*']);
    expect([...(menu.permissions as string[])].sort()).toEqual(
      [
        ...[
          'menu_context',
          'menu_ready',
          'menu_close',
          'pane_focus',
          'tab_open',
          'tab_new_task',
        ].map(permission),
        'core:event:allow-listen',
        'core:event:allow-unlisten',
      ].sort(),
    );
    for (const command of [
      'menu_open',
      'tabs_snapshot',
      'tab_select',
      'tab_close',
      'server_fetch',
    ]) {
      expect(menu.permissions, command).not.toContain(permission(command));
    }
    for (const name of ['page', 'tab']) {
      const capability = await json('capabilities', `${name}.json`);
      for (const command of ['menu_open', 'menu_context', 'menu_ready', 'menu_close']) {
        expect(capability.permissions, `${name} ${command}`).not.toContain(permission(command));
      }
    }
    const everyGranted = new Set<string>();
    for (const name of ['page', 'list', 'tabbar', 'tab', 'menu']) {
      const capability = await json('capabilities', `${name}.json`);
      for (const entry of capability.permissions as string[]) everyGranted.add(entry);
    }
    for (const command of declared) {
      expect(everyGranted.has(permission(command ?? '')), String(command)).toBe(true);
    }
  });
});

describe('streaming', () => {
  it('[client-app-049] serverFetch returns a stream that yields chunks in order, including those sent before the head', async () => {
    const internals = installInternals((command, args) => {
      if (command !== 'server_fetch') return undefined;
      const { channel } = args;
      internals.deliver(channel, 1, bytes(2, 2));
      internals.deliver(channel, 0, bytes(1));
      setTimeout(() => {
        internals.deliver(channel, 2, bytes(3, 3, 3));
        internals.deliver(channel, 3, { end: true });
      }, 5);
      return { fetchId: 9, status: 201, headers: { 'content-type': 'text/plain' } };
    });
    const response = await createBridge().serverFetch('s', 'GET', '/api/x', {}, null);

    expect(response.status).toBe(201);
    expect(response.headers).toEqual({ 'content-type': 'text/plain' });
    expect(await readAll(response.body as ReadableStream<Uint8Array>)).toEqual([
      [1],
      [2, 2],
      [3, 3, 3],
    ]);
    expect(internals.invoke).toHaveBeenCalledWith(
      'server_fetch',
      expect.objectContaining({
        serverId: 's',
        method: 'GET',
        path: '/api/x',
        headers: {},
        body: null,
      }),
    );
  });

  it('[client-app-049] a native error ends the stream with that error', async () => {
    const internals = installInternals((command, args) => {
      if (command !== 'server_fetch') return undefined;
      internals.deliver(args.channel, 0, bytes(7));
      internals.deliver(args.channel, 1, { error: 'request failed' });
      return { fetchId: 1, status: 200, headers: {} };
    });
    const response = await createBridge().serverFetch('s', 'GET', '/api/x', {}, null);
    await expect(readAll(response.body as ReadableStream<Uint8Array>)).rejects.toThrow(
      'request failed',
    );
  });

  it('[client-app-049] cancelling the stream cancels the native request', async () => {
    const internals = installInternals((command) =>
      command === 'server_fetch' ? { fetchId: 42, status: 200, headers: {} } : undefined,
    );
    const response = await createBridge().serverFetch('s', 'GET', '/api/x', {}, null);
    await (response.body as ReadableStream<Uint8Array>).cancel();
    expect(internals.invoke).toHaveBeenCalledWith('server_fetch_cancel', { fetchId: 42 });
    expect(internals.invoke.mock.calls.filter(([c]) => c === 'server_fetch_cancel')).toHaveLength(
      1,
    );
  });

  it('[client-app-049] a native refusal rejects the call', async () => {
    installInternals((command) => {
      if (command === 'server_fetch') throw 'refused path: dot segment';
      return undefined;
    });
    const rejection = await createBridge()
      .serverFetch('s', 'GET', '/api/../x', {}, null)
      .catch((failure: unknown) => failure);
    expect(rejection).toBeInstanceOf(Error);
    expect(rejection).not.toBeInstanceOf(TypeError);
    expect((rejection as Error).message).toBe('refused path: dot segment');
  });

  it('[client-app-049] a lost connection rejects the call as a TypeError, as fetch does', async () => {
    installInternals((command) => {
      if (command === 'server_fetch') throw 'request failed: connection failed';
      return undefined;
    });
    const rejection = await createBridge()
      .serverFetch('s', 'GET', '/api/x', {}, null)
      .catch((failure: unknown) => failure);
    expect(rejection).toBeInstanceOf(TypeError);
    expect((rejection as TypeError).message).toBe('request failed: connection failed');
    expect((rejection as TypeError).cause).toBeInstanceOf(Error);
  });
});

describe('sign-in', () => {
  it('[client-app-037] handoffFinish rejects while the flow is pending', async () => {
    let status = 'pending';
    const internals = installInternals(() => ({ status }));
    const bridge = createBridge();
    await expect(bridge.handoffFinish('s', 'flow', 'verifier')).rejects.toThrow(/pending/);
    expect(internals.invoke).toHaveBeenCalledWith('handoff_finish', {
      serverId: 's',
      flow: 'flow',
      verifier: 'verifier',
    });
    status = 'signed-in';
    await expect(bridge.handoffFinish('s', 'flow', 'verifier')).resolves.toBeUndefined();
  });
});

const ALPHA = {
  id: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
  name: 'Alpha',
  url: 'https://a.example.test/',
};
const BETA = {
  id: '0b9e4c1a-7d2f-4a55-9c3e-5f1d8a7b6c42',
  name: 'Beta',
  url: 'https://b.example.test/',
};

const GAMMA = {
  id: '3f2a9c1e-5b7d-4e08-8a6f-1c9d0e2b4a77',
  name: 'Gamma',
  url: 'https://g.example.test/',
};

type Entry = typeof ALPHA;

async function seedNamespace(id: string): Promise<void> {
  const namespace = serverNamespace(id);
  namespace.local.set('theme', 'dark');
  await namespace.secrets.put('token', 'x');
}

async function namespaceExists(id: string): Promise<boolean> {
  const databases = await indexedDB.databases();
  return (
    databases.some((database) => database.name === `rumo:${id}`) ||
    localStorage.getItem(`ab:${id}:theme`) !== null
  );
}

async function clearStorage(): Promise<void> {
  localStorage.clear();
  for (const database of await indexedDB.databases()) {
    if (database.name !== undefined) indexedDB.deleteDatabase(database.name);
  }
}

const argsOf = (internals: ReturnType<typeof installInternals>, command: string): unknown[] =>
  internals.invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args);

function press(root: ParentNode, label: string, index = 0): void {
  const buttons = [...root.querySelectorAll('button')].filter(
    (button) => button.textContent === label,
  );
  const button = buttons[index];
  if (button === undefined) throw new Error(`no ${label} button`);
  button.click();
}

const alertsText = (root: ParentNode): string =>
  [...root.querySelectorAll('[role="alert"]')]
    .map((alert) => alert.textContent ?? '')
    .filter((text) => text !== '')
    .join('\n');

interface ListSetup {
  servers: Entry[];
  failures?: { name: string; text: string }[];
  handlers?: Record<string, (args: Record<string, unknown>) => unknown>;
  draft?: { name: string; address: string };
  options?: Parameters<typeof mountList>[1];
}

async function mountPage(setup: ListSetup): Promise<{
  root: HTMLElement;
  internals: ReturnType<typeof installInternals>;
}> {
  const internals = installInternals((command, args) => {
    const custom = setup.handlers?.[command];
    if (custom) return custom(args);
    if (command === 'list_servers') return setup.servers;
    if (command === 'take_open_failures') return setup.failures ?? [];
    if (command === 'list_is_complete') return true;
    if (command === 'list_add_draft') return setup.draft;
    return undefined;
  });
  document.body.innerHTML = '<div id="root"></div>';
  const root = document.getElementById('root') as HTMLElement;
  await mountList(root, setup.options);
  return { root, internals };
}

function viewport(narrow: boolean): void {
  window.matchMedia = ((query: string) =>
    ({
      matches: narrow && query.includes('480px'),
      media: query,
    }) as MediaQueryList) as typeof window.matchMedia;
}

describe('server list page', () => {
  beforeEach(() => {
    viewport(false);
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(clearStorage);

  it("[client-app-003] an open failure shows the error with the server's name", async () => {
    const { root, internals } = await mountPage({
      servers: [ALPHA],
      handlers: {
        open_server: () => {
          throw 'Alpha could not be opened: the server did not answer';
        },
      },
    });
    expect(root.querySelectorAll('li')).toHaveLength(1);
    press(root, 'Open');
    await vi.waitFor(() => {
      expect(alertsText(root)).toContain('Alpha could not be opened');
    });
    expect(argsOf(internals, 'open_server')).toEqual([{ serverId: ALPHA.id }]);
  });

  it('[client-app-007] removing from the list deletes the web namespace and offers Retry when it keeps failing', async () => {
    await seedNamespace(ALPHA.id);
    const listed = [ALPHA];
    const handlers = {
      list_servers: () => listed,
      list_remove_server: () => {
        listed.splice(0);
        return { purge: ALPHA.id };
      },
    };
    const { root } = await mountPage({ servers: listed, handlers });
    expect(await namespaceExists(ALPHA.id)).toBe(true);
    press(root, 'Remove');
    await vi.waitFor(async () => {
      expect(await namespaceExists(ALPHA.id)).toBe(false);
    });
    expect(root.querySelectorAll('li')).toHaveLength(0);
    expect(alertsText(root)).toBe('');

    listed.push(BETA);
    let failing = true;
    const destroyNamespace = vi.fn(async () => {
      if (failing) throw new Error('blocked');
    });
    const failed = await mountPage({
      servers: listed,
      handlers: {
        list_servers: () => listed,
        list_remove_server: () => ({ purge: BETA.id }),
      },
      options: { destroyNamespace, retryDelaysMs: [0, 0] },
    });
    press(failed.root, 'Remove');
    await vi.waitFor(() => {
      expect(alertsText(failed.root)).toContain("Couldn't delete the stored data of Beta.");
    });
    expect(destroyNamespace).toHaveBeenCalledTimes(3);
    expect(destroyNamespace).toHaveBeenCalledWith(BETA.id);

    failing = false;
    press(failed.root.querySelector('[role="alert"]') as HTMLElement, 'Retry');
    await vi.waitFor(() => {
      expect(destroyNamespace).toHaveBeenCalledTimes(4);
    });
    expect(alertsText(failed.root)).toBe('');
  });

  it('[client-app-008] the list page deletes namespaces of servers no longer listed', async () => {
    await seedNamespace(ALPHA.id);
    await seedNamespace(BETA.id);
    localStorage.setItem('ab:device:theme', 'dark');
    await mountPage({ servers: [ALPHA] });
    await vi.waitFor(async () => {
      expect(await namespaceExists(BETA.id)).toBe(false);
    });
    expect(await namespaceExists(ALPHA.id)).toBe(true);
    expect(localStorage.getItem('ab:device:theme')).toBe('dark');
  });

  it('[client-app-008] nothing is deleted when the list cannot be read', async () => {
    await seedNamespace(BETA.id);
    const { root } = await mountPage({
      servers: [],
      handlers: {
        list_servers: () => {
          throw 'the list could not be read';
        },
      },
    });
    expect(alertsText(root)).toContain('the list could not be read');
    expect(await namespaceExists(BETA.id)).toBe(true);
  });

  it('[client-app-008] nothing is deleted while the native list is incomplete', async () => {
    await seedNamespace(BETA.id);
    const { internals } = await mountPage({
      servers: [ALPHA],
      handlers: { list_is_complete: () => false },
    });
    expect(argsOf(internals, 'list_is_complete')).toHaveLength(1);
    expect(await namespaceExists(BETA.id)).toBe(true);
  });

  it('[client-app-015] failures recorded before the list loaded are shown', async () => {
    const { root, internals } = await mountPage({
      servers: [],
      failures: [
        { name: 'Alpha', text: 'Alpha could not be opened: the server did not answer' },
        {
          name: 'Rumo',
          text: 'That link uses a handover version this app does not understand.',
        },
      ],
    });
    expect(alertsText(root)).toContain('Alpha could not be opened');
    expect(alertsText(root)).toContain('handover version');
    expect(argsOf(internals, 'take_open_failures')).toHaveLength(1);
  });

  it("[client-app-002] the add form uses the web client's texts for a blank name and an address problem", async () => {
    const { root, internals } = await mountPage({
      servers: [],
      handlers: {
        list_add_server: () => {
          throw 'address insecure';
        },
      },
    });
    const [name, address] = [...root.querySelectorAll('form input')] as HTMLInputElement[];
    const submit = (): void => {
      root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    };

    submit();
    expect(alertsText(root)).toContain(BLANK_NAME_MESSAGE);
    expect(argsOf(internals, 'list_add_server')).toEqual([]);

    (name as HTMLInputElement).value = 'Remote';
    (address as HTMLInputElement).value = 'http://board.example.test';
    submit();
    await vi.waitFor(() => {
      expect(alertsText(root)).toContain(addressProblemMessage('insecure', true));
    });
    expect(alertsText(root)).not.toContain(BLANK_NAME_MESSAGE);
  });

  it('the add form has no placeholders and a blank name focuses its field with the problem scrolled into view', async () => {
    const { root } = await mountPage({ servers: [] });
    const [name] = [...root.querySelectorAll('form input')] as HTMLInputElement[];
    expect(name?.hasAttribute('placeholder')).toBe(false);
    root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    const problem = root.querySelector<HTMLElement>('#add-problem');
    expect(document.activeElement).toBe(name);
    expect(problem?.parentElement?.classList.contains('add')).toBe(true);
    expect(name?.getAttribute('aria-describedby')).toBe('add-problem');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('below 480 px the add problem sits inside the field it is about', async () => {
    viewport(true);
    const { root } = await mountPage({
      servers: [],
      handlers: {
        list_add_server: () => {
          throw 'address insecure';
        },
      },
    });
    const [name, address] = [...root.querySelectorAll('form input')] as HTMLInputElement[];
    const form = root.querySelector('form');
    form?.dispatchEvent(new Event('submit', { cancelable: true }));
    const problem = root.querySelector<HTMLElement>('#add-problem');
    expect(problem?.parentElement).toBe(name?.closest('.name'));

    (name as HTMLInputElement).value = 'Remote';
    (address as HTMLInputElement).value = 'http://board.example.test';
    form?.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      expect(problem?.parentElement).toBe(address?.closest('.address'));
    });
    expect(document.activeElement).toBe(address);
    expect(address?.getAttribute('aria-describedby')).toBe('add-problem');
  });

  it('[client-app-005] renaming from the list sends the new name and refuses a blank one', async () => {
    const { root, internals } = await mountPage({ servers: [ALPHA] });
    press(root, 'Rename');
    const input = root.querySelector('form input') as HTMLInputElement;
    expect(input.value).toBe('Alpha');
    input.value = '  ';
    root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(alertsText(root)).toContain(BLANK_NAME_MESSAGE);
    expect(argsOf(internals, 'rename_server')).toEqual([]);

    input.value = 'Gamma';
    root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      expect(argsOf(internals, 'rename_server')).toEqual([{ serverId: ALPHA.id, name: 'Gamma' }]);
    });
  });
});

describe('server list rows and head', () => {
  afterEach(clearStorage);

  const buttonNames = (item: Element | null): string[] =>
    [...(item?.querySelectorAll('button') ?? [])].map((control) => control.textContent ?? '');
  const allServers = (root: ParentNode): HTMLElement | undefined =>
    [...root.querySelectorAll<HTMLElement>('button')].find(
      (control) => control.textContent === 'All servers',
    );

  it('heads the page Servers with the count and shows All servers only while a server is listed', async () => {
    const filled = await mountPage({ servers: [ALPHA, BETA] });
    expect(filled.root.querySelector('h1')?.textContent).toBe('Servers');
    expect(filled.root.querySelector('.count')?.textContent).toBe('2');
    expect(allServers(filled.root)?.hidden).toBe(false);

    const none = await mountPage({ servers: [] });
    expect(allServers(none.root)?.hidden).toBe(true);
    expect(none.root.querySelector<HTMLElement>('.empty')?.hidden).toBe(false);
    expect(none.root.querySelector<HTMLElement>('.empty')?.textContent).toContain('No servers yet');
  });

  it('orders the row buttons Remove, Rename, Open', async () => {
    const { root } = await mountPage({ servers: [ALPHA] });
    expect(buttonNames(root.querySelector('li'))).toEqual(['Remove', 'Rename', 'Open']);
  });

  it('offers Retry on a failed open and Retry opens the server again', async () => {
    let attempts = 0;
    const { root, internals } = await mountPage({
      servers: [ALPHA],
      handlers: {
        open_server: () => {
          attempts += 1;
          if (attempts === 1) throw 'Alpha could not be opened: refused';
        },
      },
    });
    press(root, 'Open');
    await vi.waitFor(() => {
      expect(alertsText(root)).toContain('Alpha could not be opened');
    });
    press(root.querySelector('[role="alert"]') as HTMLElement, 'Retry');
    await vi.waitFor(() => {
      expect(argsOf(internals, 'open_server')).toHaveLength(2);
    });
    expect(alertsText(root)).toBe('');
  });

  it('shows the unreachable line for the servers list_unreachable returns and drops it after a good open', async () => {
    let records: { serverId: string; at: number }[] = [
      { serverId: ALPHA.id, at: Date.now() / 1000 - 90 },
    ];
    const { root } = await mountPage({
      servers: [ALPHA, BETA],
      handlers: {
        list_unreachable: () => records,
        open_server: () => {
          records = [];
        },
      },
    });
    const [first, second] = [...root.querySelectorAll('li')];
    expect(first?.querySelector('.state')?.textContent).toBe('Could not be reached, 1 min ago');
    expect(second?.querySelector('.state')).toBeNull();

    press(first as HTMLElement, 'Open');
    await vi.waitFor(() => {
      expect(root.querySelector('.state')).toBeNull();
    });
  });

  it('reads Opening… and disables the row while the server opens', async () => {
    let finish: () => void = () => undefined;
    const { root } = await mountPage({
      servers: [ALPHA],
      handlers: {
        open_server: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      },
    });
    press(root, 'Open');
    const item = root.querySelector('li');
    expect(buttonNames(item)).toEqual(['Remove', 'Rename', 'Opening…']);
    expect([...(item?.querySelectorAll('button') ?? [])].every((control) => control.disabled)).toBe(
      true,
    );

    finish();
    await vi.waitFor(() => {
      expect(buttonNames(root.querySelector('li'))).toEqual(['Remove', 'Rename', 'Open']);
    });
    expect(
      [...root.querySelectorAll('li button')].some((control) => control.hasAttribute('disabled')),
    ).toBe(false);
  });

  it("[client-app-054] Escape and Cancel in a rename put focus back on that row's Rename", async () => {
    const { root } = await mountPage({ servers: [ALPHA, BETA] });
    const second = root.querySelectorAll('li')[1] as HTMLElement;
    press(second, 'Rename');
    const input = second.querySelector('input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.activeElement).toBe(second.querySelector('.rename'));

    press(second, 'Rename');
    press(second, 'Cancel');
    expect(document.activeElement).toBe(second.querySelector('.rename'));
  });

  it("[client-app-054] a rename that is saved or fails leaves focus on that row's Rename", async () => {
    let failing = false;
    const { root } = await mountPage({
      servers: [ALPHA, BETA],
      handlers: {
        rename_server: () => {
          if (failing) throw 'the name is taken';
        },
      },
    });
    const renameFirst = async (): Promise<void> => {
      press(root.querySelector('li') as HTMLElement, 'Rename');
      root.querySelector('form.inline')?.dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.waitFor(() => {
        expect(root.querySelector('form.inline')).toBeNull();
      });
    };
    await renameFirst();
    expect(document.activeElement).toBe(root.querySelector('li .rename'));

    (document.activeElement as HTMLElement).blur();
    failing = true;
    await renameFirst();
    expect(document.activeElement).toBe(root.querySelector('li .rename'));
    expect(alertsText(root)).toContain('the name is taken');
  });

  it('[client-app-054] removing a server moves focus to the Open now in its place, the previous one when it was last, else Name', async () => {
    const listed = [ALPHA, BETA, GAMMA];
    const { root } = await mountPage({
      servers: listed,
      handlers: {
        list_servers: () => [...listed],
        list_remove_server: (args) => {
          listed.splice(
            listed.findIndex((entry) => entry.id === args.serverId),
            1,
          );
          return null;
        },
      },
    });
    const removeAt = async (index: number, expected: () => Element | null): Promise<void> => {
      const before = root.querySelectorAll('li').length;
      press(root.querySelectorAll('li')[index] as HTMLElement, 'Remove');
      await vi.waitFor(() => {
        expect(root.querySelectorAll('li')).toHaveLength(before - 1);
      });
      expect(document.activeElement).toBe(expected());
    };

    await removeAt(1, () => root.querySelector(`li[data-id="${GAMMA.id}"] .open`));
    await removeAt(1, () => root.querySelector(`li[data-id="${ALPHA.id}"] .open`));
    await removeAt(0, () => root.querySelector('#add-name'));
  });

  it("[client-app-054] a cancelled remove leaves focus on that row's Remove", async () => {
    const { root } = await mountPage({
      servers: [ALPHA, BETA],
      handlers: { list_remove_server: () => null },
    });
    const second = root.querySelectorAll('li')[1] as HTMLElement;
    press(second, 'Remove');
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(root.querySelectorAll('li')[1]?.querySelector('.remove'));
    });
    expect(root.querySelectorAll('li')).toHaveLength(2);
  });

  it('[client-app-054] a refresh keeps focus on the same control, and leaves a focus the user moved alone', async () => {
    const { root, internals } = await mountPage({ servers: [ALPHA, BETA] });
    const refreshed = async (): Promise<void> => {
      const reads = argsOf(internals, 'list_servers').length;
      internals.emit('servers-changed');
      await vi.waitFor(() => {
        expect(argsOf(internals, 'list_servers').length).toBeGreaterThan(reads);
      });
      await new Promise((resolve) => setTimeout(resolve));
    };
    const second = root.querySelectorAll('li')[1]?.querySelector<HTMLElement>('.rename');
    second?.focus();
    await refreshed();
    expect(document.activeElement).not.toBe(second);
    expect(document.activeElement).toBe(root.querySelectorAll('li')[1]?.querySelector('.rename'));

    const name = root.querySelector<HTMLInputElement>('#add-name');
    name?.focus();
    await refreshed();
    expect(document.activeElement).toBe(name);
  });

  it('[client-app-055] the add form is filled from the saved draft and saves every keystroke', async () => {
    const { root, internals } = await mountPage({
      servers: [ALPHA],
      draft: { name: 'Draft', address: 'https://draft.example.test' },
    });
    const [name, address] = [...root.querySelectorAll<HTMLInputElement>('form.add input')];
    expect(name?.value).toBe('Draft');
    expect(address?.value).toBe('https://draft.example.test');

    (name as HTMLInputElement).value = 'Draf';
    name?.dispatchEvent(new Event('input', { bubbles: true }));
    (address as HTMLInputElement).value = 'https://draft.example.test/x';
    address?.dispatchEvent(new Event('input', { bubbles: true }));
    expect(argsOf(internals, 'list_save_add_draft')).toEqual([
      { name: 'Draf', address: 'https://draft.example.test' },
      { name: 'Draf', address: 'https://draft.example.test/x' },
    ]);
  });

  it('[client-app-055] a draft that arrives after the user has typed does not overwrite what they typed', async () => {
    let release: (draft: { name: string; address: string }) => void = () => undefined;
    const pending = new Promise<{ name: string; address: string }>((resolve) => {
      release = resolve;
    });
    installInternals((command) => {
      if (command === 'list_servers') return [ALPHA];
      if (command === 'take_open_failures') return [];
      if (command === 'list_is_complete') return true;
      if (command === 'list_add_draft') return pending;
      return undefined;
    });
    document.body.innerHTML = '<div id="root"></div>';
    const root = document.getElementById('root') as HTMLElement;
    const mounted = mountList(root);
    const name = await vi.waitFor(() => {
      const field = root.querySelector<HTMLInputElement>('#add-name');
      expect(field).not.toBeNull();
      return field as HTMLInputElement;
    });
    name.value = 'Typed';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    release({ name: 'Draft', address: 'https://draft.example.test' });
    await mounted;
    const inputs = [...root.querySelectorAll<HTMLInputElement>('form.add input')];
    expect(inputs.map((input) => input.value)).toEqual(['Typed', '']);
  });

  it('[client-app-055] a draft that cannot be read leaves the fields empty, and a successful add clears the draft', async () => {
    const failed = await mountPage({
      servers: [],
      handlers: {
        list_add_draft: () => {
          throw 'no draft';
        },
      },
    });
    const inputs = [...failed.root.querySelectorAll<HTMLInputElement>('form.add input')];
    expect(inputs.map((input) => input.value)).toEqual(['', '']);

    const { root, internals } = await mountPage({
      servers: [ALPHA],
      draft: { name: 'Remote', address: 'https://remote.example.test' },
      handlers: { list_add_server: () => undefined },
    });
    root.querySelector('form.add')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      expect(argsOf(internals, 'list_save_add_draft')).toEqual([{ name: '', address: '' }]);
    });
    expect(
      [...root.querySelectorAll<HTMLInputElement>('form.add input')].map((input) => input.value),
    ).toEqual(['', '']);
  });

  it('gives the name, the address and the unreachable line their whole text as a tooltip', async () => {
    const long = {
      id: ALPHA.id,
      name: 'A very long server name',
      url: 'https://a-very-long-address.example.test/',
    };
    const { root } = await mountPage({
      servers: [long],
      handlers: { list_unreachable: () => [{ serverId: long.id, at: Date.now() / 1000 - 90 }] },
    });
    expect(root.querySelector('.entry strong')?.getAttribute('title')).toBe(long.name);
    expect(root.querySelector('.entry small')?.getAttribute('title')).toBe(long.url);
    const state = root.querySelector('.entry .state');
    expect(state?.getAttribute('title')).toBe('Could not be reached, 1 min ago');
    expect(state?.querySelector(':scope > span')?.textContent).toBe(
      'Could not be reached, 1 min ago',
    );
  });

  it('reserves the busy label on Open and Save without changing their text', async () => {
    const { root } = await mountPage({ servers: [ALPHA] });
    const reserved = (control: Element | null): string | null | undefined =>
      control?.querySelector('.label')?.getAttribute('data-reserve');
    expect(reserved(root.querySelector('.open'))).toBe('Opening…');
    press(root, 'Rename');
    expect(reserved(root.querySelector('form.inline button[type="submit"]'))).toBe('Saving…');
  });

  it('puts the blank-name and add errors under their field as its description', async () => {
    const { root } = await mountPage({
      servers: [ALPHA],
      handlers: {
        list_add_server: () => {
          throw 'address insecure';
        },
      },
    });
    const describedBy = (input: Element): string | undefined => {
      const id = input.getAttribute('aria-describedby');
      return (id !== null ? document.getElementById(id)?.textContent : undefined) ?? undefined;
    };
    const [name, address] = [...root.querySelectorAll<HTMLInputElement>('form.add input')];
    const submit = (form: Element | null): void => {
      form?.dispatchEvent(new Event('submit', { cancelable: true }));
    };

    submit(root.querySelector('form.add'));
    expect(describedBy(name as HTMLInputElement)).toBe(BLANK_NAME_MESSAGE);
    expect(address?.hasAttribute('aria-describedby')).toBe(false);

    (name as HTMLInputElement).value = 'Remote';
    (address as HTMLInputElement).value = 'http://board.example.test';
    submit(root.querySelector('form.add'));
    await vi.waitFor(() => {
      expect(describedBy(address as HTMLInputElement)).toBe(
        addressProblemMessage('insecure', true),
      );
    });
    expect(name?.hasAttribute('aria-describedby')).toBe(false);

    press(root, 'Rename');
    const rename = root.querySelector('form.inline input') as HTMLInputElement;
    rename.value = '';
    submit(root.querySelector('form.inline'));
    expect(describedBy(rename)).toBe(BLANK_NAME_MESSAGE);
  });
});
