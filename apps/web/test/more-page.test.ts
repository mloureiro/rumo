import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeBoard } from './fake-board.js';
import { renderApp } from './render.js';
import { media } from './setup.js';
import { openTwoServers } from './two-servers.js';

beforeEach(() => {
  media.phone = true;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const open = (options: ConstructorParameters<typeof FakeBoard>[0], path = '/more') => {
  const fake = new FakeBoard(options);
  vi.stubGlobal('fetch', fake.fetch);
  return { fake, ...renderApp({ path, check: fake.check }) };
};

const account = (): HTMLElement => screen.getByRole('main');

describe('phone Account page', () => {
  it('[web-556] the bottom bar has Account as its fourth item and it opens the page', async () => {
    const { user, router } = open({ session: 'valid' }, '/');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Board', 'List', 'Automation', 'Account']);
    await user.click(within(nav).getByRole('link', { name: 'Account' }));
    expect(router.state.location.pathname).toBe('/more');
    expect(within(nav).getByRole('link', { name: 'Account' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('[web-556] Account stays the current item on Settings, which it opens', async () => {
    const { user, router } = open({ session: 'valid' });
    await user.click(await within(account()).findByRole('link', { name: 'Settings' }));
    expect(router.state.location.pathname).toBe('/settings');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Account' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('[web-556] lists who is signed in, Closed, Settings, the servers, the colour scheme, Lock and Sign out', async () => {
    open({ session: 'valid' });
    expect(await screen.findByRole('heading', { name: 'Account' })).toBeInTheDocument();
    await waitFor(() => expect(account()).toHaveTextContent('Signed in to localhost'));
    expect(within(account()).getByRole('link', { name: 'Closed' })).toHaveAttribute(
      'href',
      '/list?status=closed',
    );
    expect(within(account()).getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    expect(
      within(account()).getByRole('radiogroup', { name: 'Colour scheme' }),
    ).toBeInTheDocument();
    expect(await within(account()).findByRole('button', { name: 'Lock' })).toBeInTheDocument();
    expect(within(account()).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    const servers = within(account()).getByRole('region', { name: 'Servers' });
    expect(
      within(servers).getByRole('button', { name: /^localhost ?Online/, current: true }),
    ).toBeInTheDocument();
  });

  it('[web-538] Manage servers opens the Servers page', async () => {
    const { user, router } = open({ session: 'valid' });
    await user.click(await screen.findByRole('link', { name: 'Manage servers' }));
    expect(router.state.location.pathname).toBe('/settings/servers');
    expect(await screen.findByRole('list', { name: 'Servers' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('[web-556] lists each server with what needs you, and a pick opens the Board on it', async () => {
    const { user, router } = await openTwoServers(
      '/more',
      { id: 'b1', title: 'On B', status: 'needs-me' },
      async () => {
        media.phone = true;
      },
    );
    const servers = await within(account()).findByRole('region', { name: 'Servers' });
    expect(
      await within(servers).findByRole('button', { name: /^All servers.*1/, current: true }),
    ).toBeInTheDocument();
    await user.click(await within(servers).findByRole('button', { name: /^Server B ?Online.*1/ }));
    expect(router.state.location.pathname).toBe('/');
    expect(await screen.findByRole('button', { name: /^Scope: Server B/ })).toBeInTheDocument();
  });

  it('[web-556] the header of a phone has no Account button', async () => {
    open({ session: 'valid' }, '/');
    await screen.findByRole('navigation', { name: 'Main' });
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: 'Account' }),
    ).toBeNull();
  });

  it('[web-556] without a login there is no Sign out and nobody signed in', async () => {
    open({ session: 'not-required' });
    expect(await screen.findByRole('button', { name: 'Lock' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(account()).not.toHaveTextContent('Signed in to');
  });

  it('[web-556] a chosen colour scheme applies', async () => {
    const { user } = open({ session: 'valid' });
    await user.click(await screen.findByRole('radio', { name: 'Dark' }));
    await waitFor(() =>
      expect(document.documentElement).toHaveAttribute('data-mantine-color-scheme', 'dark'),
    );
  });

  it('[web-556] a refused Sign out says why under its row', async () => {
    const { user, fake } = open({ session: 'valid' });
    const button = await screen.findByRole('button', { name: 'Sign out' });
    const answer = fake.fetch.getMockImplementation();
    fake.fetch.mockImplementation(async (input, init) => {
      if ((init?.method ?? 'GET') !== 'GET') return new Response('boom', { status: 500 });
      return answer?.(input, init) ?? new Response(null, { status: 500 });
    });
    await user.click(button);
    await waitFor(() => expect(account()).toHaveTextContent('Signing out failed.'));
  });

  it('[web-556] Manage servers is reached while the server does not answer', async () => {
    media.phone = true;
    renderApp({ path: '/more', check: async () => ({ state: 'unreachable' }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Manage servers' }));
    expect(await screen.findByRole('dialog', { name: 'Servers' })).toBeInTheDocument();
  });

  it('[web-557] on a desktop the address goes to Settings', async () => {
    media.phone = false;
    const { router } = open({ session: 'valid' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings'));
    await waitFor(() =>
      expect(screen.getByRole('navigation', { name: 'All pages' })).toBeInTheDocument(),
    );
  });
});

const openShortcuts = async (desktopApp = false) => {
  media.phone = false;
  const fake = new FakeBoard({ session: 'valid' });
  vi.stubGlobal('fetch', fake.fetch);
  const { user } = renderApp({ check: fake.check });
  const account = await screen.findByRole('button', { name: 'Account' });
  if (desktopApp) vi.stubGlobal('rumoBridge', { kind: 'client-app' });
  await user.click(account);
  await user.click(await screen.findByRole('menuitem', { name: 'Keyboard shortcuts' }));
  return {
    user,
    account,
    panel: await screen.findByRole('dialog', { name: 'Keyboard shortcuts' }),
  };
};

describe('keyboard shortcuts', () => {
  it('[web-558] the Account menu opens a panel of the shortcuts that exist', async () => {
    const { panel } = await openShortcuts();
    for (const name of [
      'New task',
      'Send',
      'Pick an answer',
      'Accept the suggested reply',
      'Skills',
      'Move a task in the List',
      'Move a task on the Board',
    ]) {
      expect(panel).toHaveTextContent(name);
    }
    const move = within(panel).getByText('Move a task in the List').parentElement;
    expect(move).toHaveTextContent(/List\s*Space↑↓$/);
    const board = within(panel).getByText('Move a task on the Board').parentElement;
    expect(board).toHaveTextContent(/Board\s*Space↑↓←→$/);
    expect(panel).not.toHaveTextContent('Desktop app');
  });

  it('[web-558] the desktop app adds its own shortcuts', async () => {
    const { panel } = await openShortcuts(true);
    expect(panel).toHaveTextContent('Desktop app');
    expect(panel).toHaveTextContent('Close the tab');
    expect(panel).toHaveTextContent('Split the window');
  });

  it('[web-563] C closes the panel and starts a new task with focus in the prompt', async () => {
    const { user, account } = await openShortcuts();
    await user.keyboard('c');
    const prompt = await screen.findByRole('textbox', { name: 'Prompt' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull(),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(prompt).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(account).toHaveFocus());
  });

  it('[web-559] the phone Account page offers no shortcuts', async () => {
    open({ session: 'valid' });
    await screen.findByRole('button', { name: 'Lock' });
    expect(screen.queryByRole('button', { name: 'Keyboard shortcuts' })).toBeNull();
  });
});
