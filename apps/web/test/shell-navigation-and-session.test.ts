import { MantineProvider } from '@mantine/core';
import { deriveKeys } from '@rumo/sealing';
import { MutationObserver, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient } from '../src/app/index.js';
import { INLINE_ERROR } from '../src/app/query-client.js';
import { KeysProvider, useKeys, type KeyInspector, type KeysState } from '../src/keys/index.js';
import { DATA_KEYS_NAME } from '../src/keys/stored-keys.js';
import { ServersProvider } from '../src/servers/index.js';
import { ToastProvider, Toasts, createToastHub, pageTitle } from '../src/components/index.js';
import { serverNamespace } from '../src/storage/index.js';
import {
  FakeBoard,
  MemoryChannel,
  fixedRegistry,
  nativeBridge,
  otherServer,
} from './fake-board.js';
import { GOLDEN, KeyBoard, TEST_KDF } from './key-board.js';
import { chooseFromAccountMenu, lockBehindDialogs } from './page-helpers.js';
import { alreadyUnlocked, renderApp, testEnvironment, upCheck } from './render.js';
import { media } from './setup.js';

const HOME = { id: 'srv-1', name: 'Local', url: 'http://localhost/' };

describe('header and navigation', () => {
  it('[web-001] the header holds the brand, the navigation, the gear, Account and New task in that order', async () => {
    renderApp();
    await screen.findByRole('button', { name: 'New task' });
    const nav = screen.getByRole('navigation', { name: 'Main' });
    const names = within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(names).toEqual(['Board', 'List', 'Automation']);

    const header = screen.getByRole('banner');
    const order = within(header)
      .getAllByRole('link')
      .concat(within(header).getAllByRole('button'))
      .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .map((item) => item.getAttribute('aria-label') ?? item.textContent);
    expect(order).toEqual([
      'Rumo, board',
      'Board',
      'List',
      'Automation',
      'Settings',
      'Account',
      'New task',
    ]);
  });

  it('[web-001] the current item and the gear on Settings carry aria-current', async () => {
    const { user } = renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Board' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Settings' })).not.toHaveAttribute('aria-current');

    await user.click(screen.getByRole('link', { name: 'Settings' }));
    await screen.findByRole('navigation', { name: 'Settings' });
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).queryByRole('link', { current: 'page' })).toBeNull();
  });

  it('[web-001] navigating from the header shows the page and marks its link current', async () => {
    const { user } = renderApp();
    await user.click(await screen.findByRole('link', { name: 'Automation' }));
    expect(await screen.findByRole('heading', { name: 'Automation' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Automation' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it.each([375, 768])(
    '[web-001] at %i px a bottom bar carries the navigation and Account, and there is no Menu button',
    async (width) => {
      media.width = width;
      const { user } = renderApp();
      const nav = await screen.findByRole('navigation', { name: 'Main' });
      expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1);
      expect(
        within(nav)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['Board', 'List', 'Automation', 'Account']);
      expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument();
      expect(within(nav).getByRole('link', { name: 'Board' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await user.click(within(nav).getByRole('link', { name: 'List' }));
      expect(await screen.findByRole('heading', { level: 1, name: 'List' })).toBeInTheDocument();
      expect(document.title).toBe('List · Rumo');
      expect(within(nav).getByRole('link', { name: 'List' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    },
  );

  it('[web-001] List stays the current item whatever its filter is', async () => {
    renderApp({ path: '/list?status=closed' });
    const nav = await screen.findByRole('navigation', { name: 'Main' });

    expect(within(nav).getByRole('link', { name: 'List' })).toHaveAttribute('aria-current', 'page');
  });

  const followOld = async (path: string) => {
    const { router } = renderApp({ path });
    await screen.findByRole('heading', { level: 1, name: 'List' });
    const query = new URLSearchParams(router.state.location.search);
    return {
      pathname: router.state.location.pathname,
      status: query.get('status'),
      epic: query.get('epic'),
      history: router.state.historyAction,
    };
  };

  it('[web-486] /backlog opens List on proposals and Backlog, keeping the rest of the address', async () => {
    expect(await followOld('/backlog?epic=x')).toEqual({
      pathname: '/list',
      status: 'proposals,backlog',
      epic: 'x',
      history: 'REPLACE',
    });
  });

  it('[web-487] /closed opens List on Closed, keeping the rest of the address', async () => {
    expect(await followOld('/closed?epic=x')).toEqual({
      pathname: '/list',
      status: 'closed',
      epic: 'x',
      history: 'REPLACE',
    });
  });

  it('[web-001] the desktop width has the header navigation and no bottom bar', async () => {
    renderApp();
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1);
    expect(nav.closest('header')).not.toBeNull();
  });

  it('[web-001] the compact header has a New task icon button in place of the labelled one', async () => {
    media.width = 768;
    renderApp();
    const button = await screen.findByRole('button', { name: 'New task' });
    expect(button).toHaveTextContent('');
    expect(screen.getByRole('button', { name: 'Account' })).toBeInTheDocument();
  });
});

describe('Account menu', () => {
  const open = async (user: ReturnType<typeof renderApp>['user']) => {
    await user.click(await screen.findByRole('button', { name: 'Account' }));
    return screen.findByRole('menu');
  };

  afterEach(() => vi.unstubAllGlobals());

  it('[web-001] a signed-in unlocked session sees every row', async () => {
    const fake = new FakeBoard({ session: 'valid' });
    vi.stubGlobal('fetch', fake.fetch);
    const { user } = renderApp({ check: fake.check, registry: fixedRegistry([HOME]) });
    const menu = await open(user);
    expect(menu).toHaveTextContent('Signed in to Local');
    const rows = Array.from(menu.querySelectorAll('[role^="menuitem"]')).map(
      (item) => item.textContent,
    );
    expect(rows).toEqual([
      'Servers',
      'Light',
      'Dark',
      'System',
      'Keyboard shortcuts',
      'Lock',
      'Sign out',
    ]);
    expect(within(menu).getByRole('menuitemradio', { name: 'System' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('[web-001] a server without login has no Sign out and no signed-in line', async () => {
    const fake = new FakeBoard({ session: 'not-required' });
    vi.stubGlobal('fetch', fake.fetch);
    const { user } = renderApp({ check: fake.check, registry: fixedRegistry([HOME]) });
    const menu = await open(user);
    expect(within(menu).getByRole('menuitem', { name: 'Lock' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Sign out' })).toBeNull();
    expect(menu).not.toHaveTextContent('Signed in to');
  });

  it('[web-271] Servers… is in the menu only where Settings cannot open, and opens the servers dialog', async () => {
    const fake = new FakeBoard({ session: 'none' });
    vi.stubGlobal('fetch', fake.fetch);
    const { user } = renderApp({ check: fake.check, registry: fixedRegistry([HOME]) });
    await screen.findByRole('heading', { name: 'Sign in' });
    await chooseFromAccountMenu(user, 'Servers…');
    expect(await screen.findByRole('dialog', { name: 'Servers' })).toBeInTheDocument();
  });

  it('[web-538] Servers in the menu opens the Servers page where Settings can open', async () => {
    const fake = new FakeBoard({ session: 'valid' });
    vi.stubGlobal('fetch', fake.fetch);
    const { user, router } = renderApp({ check: fake.check, registry: fixedRegistry([HOME]) });
    const menu = await open(user);
    expect(within(menu).queryByRole('menuitem', { name: 'Servers…' })).toBeNull();
    await user.click(within(menu).getByRole('menuitem', { name: 'Servers' }));
    expect(router.state.location.pathname).toBe('/settings/servers');
    expect(await screen.findByRole('list', { name: 'Servers' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('[web-271] Servers… stays in the menu while the server is unreachable', async () => {
    const { user } = renderApp({ check: async () => ({ state: 'unreachable' }) });
    await user.click(await screen.findByRole('button', { name: 'Account' }));
    expect(await screen.findByRole('menuitem', { name: 'Servers…' })).toBeInTheDocument();
  });

  it('[web-271] Servers… stays in the menu while the key is locked', async () => {
    const board = new KeyBoard();
    vi.stubGlobal('fetch', board.fetch);
    const { user } = renderApp({
      check: 'real',
      inspectKeys: 'real',
      kdf: TEST_KDF,
      registry: fixedRegistry([HOME]),
    });
    await screen.findByLabelText('Passphrase');
    await user.click(screen.getByRole('button', { name: 'Account' }));
    expect(await screen.findByRole('menuitem', { name: 'Servers…' })).toBeInTheDocument();
  });
});

describe('locked and signed-out header', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('[web-001] while locked the header holds the mark and Account only and c does nothing', async () => {
    const board = new KeyBoard();
    vi.stubGlobal('fetch', board.fetch);
    const { user } = renderApp({
      check: 'real',
      inspectKeys: 'real',
      kdf: TEST_KDF,
      registry: fixedRegistry([HOME]),
    });
    await screen.findByLabelText('Passphrase');
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'Rumo, board' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Account' })).toBeInTheDocument();
    expect(within(header).queryByRole('navigation')).toBeNull();
    expect(within(header).queryByRole('button', { name: 'New task' })).toBeNull();
    expect(within(header).queryByRole('link', { name: 'Settings' })).toBeNull();
    await user.keyboard('c');
    expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull();
  });

  it('[web-001] while signed out the header holds the mark and Account only', async () => {
    const fake = new FakeBoard({ session: 'none' });
    vi.stubGlobal('fetch', fake.fetch);
    renderApp({ check: fake.check, registry: fixedRegistry([HOME]) });
    await screen.findByRole('heading', { name: 'Sign in' });
    const header = screen.getByRole('banner');
    expect(within(header).queryByRole('navigation')).toBeNull();
    expect(within(header).queryByRole('button', { name: 'New task' })).toBeNull();
    expect(within(header).getByRole('button', { name: 'Account' })).toBeInTheDocument();
  });
});

describe('keyboard order', () => {
  it('[web-080] activating a header link puts the next Tab stop at the top of the page', async () => {
    const { user } = renderApp();
    await user.click(await screen.findByRole('link', { name: 'Automation' }));
    await screen.findByRole('heading', { name: 'Automation' });
    await user.tab();
    expect(await screen.findByRole('link', { name: 'Rumo, board' })).toHaveFocus();
  });
});

describe('New task', () => {
  it('[web-002] the New task button opens the New task form', async () => {
    const { user } = renderApp();
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toBeInTheDocument();
  });

  it('[web-002] pressing c opens the New task form', async () => {
    const { user } = renderApp();
    await screen.findByRole('button', { name: 'New task' });
    await user.keyboard('c');
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it('[web-002] typing a c in a field does not open another form', async () => {
    const { user } = renderApp();
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    const prompt = await screen.findByRole('textbox', { name: 'Prompt' });
    await user.type(prompt, 'cc');
    expect(prompt).toHaveValue('cc');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('[web-002] modified c shortcuts are left to the browser', async () => {
    const { user } = renderApp();
    await screen.findByRole('navigation', { name: 'Main' });
    await user.keyboard('{Control>}c{/Control}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('colour scheme', () => {
  const choose = (user: ReturnType<typeof renderApp>['user'], name: RegExp) =>
    chooseFromAccountMenu(user, name, 'menuitemradio');

  it('[web-003] the user switches light, dark and system and the choice is kept on this device', async () => {
    const { user, unmount } = renderApp();
    await choose(user, /^dark$/i);
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
    expect(localStorage.getItem('ab:device:color-scheme')).toBe('dark');

    await choose(user, /^light$/i);
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'light');

    await choose(user, /^system$/i);
    expect(localStorage.getItem('ab:device:color-scheme')).toBe('auto');
    unmount();
  });

  it('[web-003] a saved choice is applied on the next visit', async () => {
    localStorage.setItem('ab:device:color-scheme', 'dark');
    const { user } = renderApp();
    await screen.findByRole('navigation', { name: 'Main' });
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
    await user.click(screen.getByRole('button', { name: 'Account' }));
    expect(await screen.findByRole('menuitemradio', { name: 'Dark' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('[web-003] system follows the operating system', async () => {
    media.dark = true;
    renderApp();
    await screen.findByRole('navigation', { name: 'Main' });
    expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark');
  });
});

describe('page titles', () => {
  it('[web-018] a title is the page or task title followed by Rumo', () => {
    expect(pageTitle('Settings')).toBe('Settings · Rumo');
    expect(pageTitle('Fix the login bug')).toBe('Fix the login bug · Rumo');
    expect(pageTitle(null)).toBe('Rumo');
  });

  it('[web-018] each page sets its own title and a navigation changes it', async () => {
    const { user } = renderApp();
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(document.title).toBe('Board · Rumo');
    await user.click(screen.getByRole('link', { name: 'List' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'List' })).toBeInTheDocument();
    expect(document.title).toBe('List · Rumo');
    await user.click(screen.getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('navigation', { name: 'Settings' })).toBeInTheDocument();
    expect(document.title).toBe('Machines · Rumo');
  });

  it('[web-018] an unknown address says so in the title', async () => {
    renderApp({ path: '/nowhere' });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(document.title).toBe('Page not found · Rumo');
  });
});

describe('sign-out and other tabs', () => {
  afterEach(() => vi.unstubAllGlobals());

  const signedIn = (session: 'valid' | 'not-required' = 'valid') => {
    const fake = new FakeBoard({ session });
    const tabs = new MemoryChannel();
    vi.stubGlobal('fetch', fake.fetch);
    const view = renderApp({
      check: fake.check,
      registry: fixedRegistry([HOME]),
      sessionChannel: tabs.channel,
      environment: testEnvironment(),
    });
    return { fake, tabs, ...view };
  };

  it('[web-005] signing out locks the page, shows Signed out and tells the other tabs', async () => {
    const { fake, tabs, user } = signedIn();
    localStorage.setItem('ab:srv-1:draft:new', 'unsent text');
    await chooseFromAccountMenu(user, 'Sign out');
    expect(await screen.findByRole('heading', { name: 'Signed out' })).toBeInTheDocument();
    expect(fake.callsTo('/api/auth/logout')).toHaveLength(1);
    expect(tabs.posted).toEqual([{ serverId: 'srv-1', event: 'signed-out' }]);
    expect(localStorage.getItem('ab:srv-1:draft:new')).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Sign out' })).toBeNull();
  });

  it('[web-005] a server without login shows no sign-out', async () => {
    signedIn('not-required');
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Sign out' })).toBeNull();
  });

  it('[web-005] signing out of another server drops its client token', async () => {
    const fake = new FakeBoard({ session: 'valid' });
    vi.stubGlobal('fetch', fake.fetch);
    await serverNamespace('server-b').secrets.put('client-token', fake.token);
    const { user } = renderApp({
      check: fake.check,
      registry: fixedRegistry([otherServer]),
      sessionChannel: null,
    });
    await chooseFromAccountMenu(user, 'Sign out');
    await screen.findByRole('heading', { name: 'Signed out' });
    expect(await serverNamespace('server-b').secrets.get('client-token')).toBeUndefined();
  });

  it('[web-005] in a wrapper signing out goes through the bridge', async () => {
    const fake = new FakeBoard({ session: 'valid' });
    const bridge = nativeBridge(fake);
    vi.stubGlobal('fetch', fake.fetch);
    const { user } = renderApp({
      check: fake.check,
      registry: fixedRegistry([otherServer]),
      context: { pageOrigin: 'tauri://localhost', bridge },
      sessionChannel: null,
    });
    await chooseFromAccountMenu(user, 'Sign out');
    await screen.findByRole('heading', { name: 'Signed out' });
    expect(bridge.signedOut).toEqual(['server-b']);
    expect(fake.callsTo('/api/auth/logout')).toHaveLength(0);
  });

  it('[web-230] a failed sign-out leaves the menu open with the reason under the item and a toast that leaves by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fake = new FakeBoard({ session: 'valid' });
      const bridge = {
        ...nativeBridge(fake),
        signOut: () => Promise.reject(new TypeError('Failed to fetch')),
      };
      const sentence = 'Signing out failed. The connection to the server was lost.';
      vi.stubGlobal('fetch', fake.fetch);
      const { user } = renderApp({
        check: fake.check,
        registry: fixedRegistry([otherServer]),
        context: { pageOrigin: 'tauri://localhost', bridge },
        sessionChannel: null,
      });
      await chooseFromAccountMenu(user, 'Sign out');
      const menu = await screen.findByRole('menu');
      expect(await within(menu).findByRole('alert')).toHaveTextContent(sentence);
      expect(screen.getAllByText(sentence)).toHaveLength(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      expect(screen.getAllByText(sentence)).toHaveLength(1);
      expect(within(screen.getByRole('menu')).getByRole('alert')).toHaveTextContent(sentence);
    } finally {
      vi.useRealTimers();
    }
  });

  it('[web-008] a sign-out in another tab resets this tab to the sign-in page', async () => {
    const { fake, tabs } = signedIn();
    await screen.findByRole('button', { name: 'New task' });
    fake.session = 'none';
    act(() => tabs.receive({ serverId: 'srv-1', event: 'signed-out' }));
    expect(await screen.findByRole('heading', { name: 'Signed out' })).toBeInTheDocument();
  });

  it('[web-008] a sign-in in another tab resets this tab to the board', async () => {
    const fake = new FakeBoard({ session: 'none' });
    const tabs = new MemoryChannel();
    vi.stubGlobal('fetch', fake.fetch);
    renderApp({
      check: fake.check,
      registry: fixedRegistry([HOME]),
      sessionChannel: tabs.channel,
    });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    fake.session = 'valid';
    act(() => tabs.receive({ serverId: 'srv-1', event: 'signed-in' }));
    expect(await screen.findByRole('heading', { name: 'Board' })).toBeInTheDocument();
  });

  it('[web-008] signing in here tells the other tabs', async () => {
    const fake = new FakeBoard({ session: 'none' });
    const tabs = new MemoryChannel();
    vi.stubGlobal('fetch', fake.fetch);
    const spy = vi.spyOn(window, 'setInterval');
    const { user } = renderApp({
      check: fake.check,
      registry: fixedRegistry([HOME]),
      sessionChannel: tabs.channel,
    });
    await user.click(await screen.findByRole('button', { name: 'Sign in with your browser' }));
    await screen.findByText('ABCD-2345');
    fake.approve();
    const poll = spy.mock.calls.findLast((call) => call[1] === 2000)?.[0] as () => void;
    await act(async () => poll());
    await screen.findByRole('heading', { name: 'Board' });
    expect(tabs.posted).toEqual([{ serverId: 'srv-1', event: 'signed-in' }]);
    spy.mockRestore();
  });
});

describe('write feedback', () => {
  const run = (client: ReturnType<typeof createQueryClient>, mutationFn: () => Promise<unknown>) =>
    new MutationObserver(client, { mutationFn }).mutate().catch(() => undefined);

  it('[web-009] a failed write shows an error toast', async () => {
    const hub = createToastHub();
    const client = createQueryClient({
      onError: (error) => hub.push(String(error), 'lasting'),
    });
    render(
      createElement(
        MantineProvider,
        { env: 'test' },
        createElement(ToastProvider, { hub, children: createElement(Toasts) }),
      ),
    );
    await run(client, () => Promise.reject(new Error('The task was not saved.')));
    const toast = await screen.findByRole('alert');
    expect(toast).toHaveTextContent('The task was not saved.');
    expect(toast).toHaveAttribute('data-tone', 'danger');
  });

  it('[web-235] an unmarked failure gets a lasting toast and one marked inline none from the client', async () => {
    const onError = vi.fn();
    const client = createQueryClient({ onError });
    const fail = (meta?: Record<string, unknown>) =>
      new MutationObserver(client, {
        mutationFn: () => Promise.reject(new Error('refused')),
        ...(meta === undefined ? {} : { meta }),
      })
        .mutate()
        .catch(() => undefined);

    await fail();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenLastCalledWith(expect.any(Error));
    await fail(INLINE_ERROR);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('[web-009] a successful write refreshes every active view', async () => {
    const client = createQueryClient({ onError: () => undefined });
    const reads = vi.fn(async () => 'fresh');
    const observer = new QueryObserver(client, { queryKey: ['board'], queryFn: reads });
    const stop = observer.subscribe(() => undefined);
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    await run(client, async () => 'saved');
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
    stop();
  });
});

describe('Lock', () => {
  const HOME = { id: 'srv-1', name: 'Local', url: 'http://localhost/' };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("[web-004] Lock clears this server's stored keys, drafts and open dialogs and asks for the passphrase", async () => {
    const board = new KeyBoard();
    vi.stubGlobal('fetch', board.fetch);
    const { user } = renderApp({
      check: 'real',
      inspectKeys: 'real',
      kdf: TEST_KDF,
      registry: fixedRegistry([HOME]),
    });
    await user.type(await screen.findByLabelText('Passphrase'), GOLDEN.passphrase);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();

    serverNamespace('srv-1').local.set('draft:new', 'typed but not sent');
    serverNamespace('srv-2').local.set('draft:new', 'another server');
    expect(await serverNamespace('srv-1').secrets.get(DATA_KEYS_NAME)).toBeDefined();

    await lockBehindDialogs();
    expect(await screen.findByLabelText('Passphrase')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New task' })).toBeNull();
    expect(await serverNamespace('srv-1').secrets.get(DATA_KEYS_NAME)).toBeUndefined();
    expect(serverNamespace('srv-1').local.get('draft:new')).toBeNull();
    expect(serverNamespace('srv-2').local.get('draft:new')).toBe('another server');
  });

  it('[web-020] a key check that answers after the unlock does not lock the board again', async () => {
    const keys = await deriveKeys(new Uint8Array(32), 'owner');
    const locked: KeysState = { status: 'locked', owner: 'owner', keyId: keys.keyId };
    let answerLate: (state: KeysState) => void = () => undefined;
    let checks = 0;
    const inspect: KeyInspector = () => {
      checks += 1;
      return checks === 1
        ? Promise.resolve(locked)
        : new Promise((resolve) => {
            answerLate = resolve;
          });
    };
    const Probe = () => {
      const { state, adopt, reinspect } = useKeys();
      return createElement(
        'div',
        null,
        createElement('output', null, state.status),
        createElement('button', { onClick: reinspect }, 'Check again'),
        createElement('button', { onClick: () => void adopt(keys) }, 'Unlock now'),
      );
    };
    render(
      createElement(
        MantineProvider,
        { env: 'test' },
        createElement(
          QueryClientProvider,
          { client: createQueryClient({ onError: () => undefined }) },
          createElement(ServersProvider, {
            registry: fixedRegistry([HOME]),
            context: { pageOrigin: 'http://localhost', bridge: null },
            check: upCheck,
            children: createElement(KeysProvider, { inspect, children: createElement(Probe) }),
          }),
        ),
      ),
    );
    expect(await screen.findByText('locked')).toBeInTheDocument();

    await act(async () => screen.getByRole('button', { name: 'Check again' }).click());
    await waitFor(() => expect(checks).toBe(2));
    await act(async () => screen.getByRole('button', { name: 'Unlock now' }).click());
    expect(await screen.findByText('unlocked')).toBeInTheDocument();
    await act(async () => answerLate(locked));

    expect(screen.getByRole('status')).toHaveTextContent('unlocked');
  });

  it('[web-004] Lock empties the query cache and the pending writes', async () => {
    const client = createQueryClient({ onError: () => undefined });
    client.setQueryData(['tasks', 'srv-1'], ['decrypted title']);
    const pending = new MutationObserver(client, {
      mutationFn: () => new Promise<never>(() => undefined),
    });
    void pending.mutate();
    expect(client.getQueryCache().getAll()).toHaveLength(1);
    expect(client.getMutationCache().getAll()).toHaveLength(1);

    const Probe = () => {
      const { lock } = useKeys();
      return createElement('button', { onClick: () => void lock() }, 'Lock now');
    };
    render(
      createElement(
        MantineProvider,
        { env: 'test' },
        createElement(
          QueryClientProvider,
          { client },
          createElement(ServersProvider, {
            registry: fixedRegistry([HOME]),
            context: { pageOrigin: 'http://localhost', bridge: null },
            check: upCheck,
            children: createElement(KeysProvider, {
              inspect: alreadyUnlocked,
              children: createElement(Probe),
            }),
          }),
        ),
      ),
    );
    await screen.findByRole('button', { name: 'Lock now' });
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    await act(async () => screen.getByRole('button', { name: 'Lock now' }).click());
    await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0));
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});
