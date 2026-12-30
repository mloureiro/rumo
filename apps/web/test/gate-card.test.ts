import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  createBrowserRegistry,
  createNativeRegistry,
  type ConnectionState,
  type ServerEntry,
} from '../src/servers/index.js';
import type { RumoBridge } from '../src/bridge/types.js';
import { PAGE_ORIGIN, checkReturning, renderApp, serverVersion } from './render.js';

const gates: readonly (readonly [string, ConnectionState, string])[] = [
  ['sign-in', { state: 'signed-out', server: serverVersion() }, 'Sign in'],
  ['pairing', { state: 'needs-pairing', server: serverVersion() }, 'Pairing needed'],
  [
    'version',
    { state: 'too-old', message: 'Update it.', server: serverVersion() },
    'Client too old',
  ],
];

describe('gate card', () => {
  it.each(gates)(
    '[web-530] the %s screen names the server and reaches the server list',
    async (_screen, state, heading) => {
      const { user } = renderApp({ check: checkReturning(state) });
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(screen.getByText('localhost')).toBeInTheDocument();
      expect(screen.getByText('http://localhost')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Servers…' }));
      expect(await screen.findByRole('list', { name: 'Servers' })).toBeInTheDocument();
    },
  );
});

describe('a server this client cannot use', () => {
  it.each([
    ['needs-pairing', gates[1]![1], 'Pairing needed'],
    ['too-old', gates[2]![1], 'Client too old'],
  ] as const)(
    '[web-666] %s shows no navigation, on the Account page too',
    async (_state, state, heading) => {
      for (const path of ['/', '/more']) {
        const { unmount } = renderApp({ path, check: checkReturning(state) });
        expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
        expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'New task' })).toBeNull();
        unmount();
      }
    },
  );

  it.each([
    ['too-old', 'Client too old', 'Update this app, then open the server again.'],
    ['too-new', 'Server too old', 'Update Rumo Server on that computer, then open it again.'],
  ] as const)(
    '[web-667] %s says what to do and copies both versions',
    async (state, heading, next) => {
      const { user } = renderApp({
        check: checkReturning({ state, message: 'Too old.', server: serverVersion() }),
      });
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(screen.getByText(next)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Copy for a bug report' }));

      expect(await screen.findByText('Copied. Paste it into the bug report.')).toBeInTheDocument();
      expect(await navigator.clipboard.readText()).toMatch(
        /^Browser client: .*, contract \d+\nServer: .*, contract \d+$/,
      );
    },
  );
});

describe('gate card with no server', () => {
  it('[web-530] /approve still reaches the server list', async () => {
    localStorage.setItem('ab:servers', '[]');
    const { user } = renderApp({
      registry: createBrowserRegistry({ pageOrigin: PAGE_ORIGIN }),
      path: '/approve',
    });
    await user.click(await screen.findByRole('button', { name: 'Servers…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Servers' });
    expect(within(dialog).getByRole('button', { name: 'Add server' })).toBeInTheDocument();
  });
});

describe('first screen with no server', () => {
  it('[web-548] offers Add server outside Settings once the list is read, and gives way to the added server', async () => {
    localStorage.setItem('ab:servers', '[]');
    const stored = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    let release = (): void => {};
    const read = new Promise<void>((resolve) => {
      release = resolve;
    });
    const registry = {
      ...stored,
      list: async (): Promise<ServerEntry[]> => {
        await read;
        return stored.list();
      },
    };
    const { user, router } = renderApp({ registry, path: '/settings/servers' });
    const panel = (): HTMLElement | null =>
      screen.queryByRole('region', { name: 'No servers yet' });

    await screen.findAllByRole('link', { name: 'Board' });
    expect(panel()).not.toBeInTheDocument();
    release();
    expect(await screen.findByRole('button', { name: 'Add server' })).toBeInTheDocument();
    expect(panel()).not.toBeInTheDocument();

    await router.navigate('/list');
    await waitFor(() => expect(panel()).toBeInTheDocument());
    expect(screen.getByText('Add one to get started.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Servers…' })).not.toBeInTheDocument();

    await user.click(within(panel()!).getByRole('button', { name: 'Add server' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add server' });
    await user.type(within(dialog).getByLabelText('Name'), 'Home');
    await user.type(within(dialog).getByLabelText('Address'), PAGE_ORIGIN);
    await user.click(within(dialog).getByRole('button', { name: 'Add server' }));
    await waitFor(() => expect(panel()).not.toBeInTheDocument());
  });

  it("[web-548] says no server is open in the client app's All servers window, with no button", async () => {
    const bridge = { kind: 'client-app', listServers: async () => [] } as unknown as RumoBridge;
    renderApp({
      registry: createNativeRegistry(bridge),
      context: { pageOrigin: PAGE_ORIGIN, bridge },
    });

    const panel = within(await screen.findByRole('region', { name: 'No servers are open' }));
    expect(
      panel.getByText('Open a server from the Servers window. Its tasks then show here.'),
    ).toBeInTheDocument();
    expect(panel.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Add one to get started.')).not.toBeInTheDocument();
  });
});
