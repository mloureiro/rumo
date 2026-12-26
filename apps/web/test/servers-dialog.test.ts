import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RumoBridge } from '../src/bridge/types.js';
import type { KeyInspector } from '../src/keys/index.js';
import {
  addressProblemMessage,
  createBrowserRegistry,
  createNativeRegistry,
  type ConnectionCheck,
  type ServerRegistry,
} from '../src/servers/index.js';
import { signInWord } from '../src/servers-dialog/ServerRow.js';
import { testAddress } from '../src/servers-dialog/test-address.js';
import { serverNamespace } from '../src/storage/index.js';
import { BoardWorld, frozenClock } from './board-world.js';
import { serverVersion } from './versions.js';
import { nativeBridge } from './fake-board.js';
import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import {
  PAGE_ORIGIN,
  alreadyUnlocked,
  renderApp,
  versionDocument,
  type RenderOptions,
} from './render.js';
import { OWNER_KEYS } from './board-world.js';
import { chooseFromAccountMenu } from './page-helpers.js';
import { chooseServer, openScope, rowNamed } from './scope.js';

const B_ORIGIN = 'https://b.example';
const ADDRESS_RULE = 'Use https. Plain http is accepted only for localhost and 127.0.0.1.';
const WRAPPER_ADDRESS_RULE =
  'Use https. Plain http is accepted only for localhost, 127.0.0.1 and [::1].';
const LOOPBACK_REFUSAL =
  'Use localhost in place of [::1]. A browser cannot reach http://[::1] from this page.';
const LOOPBACK_PAGE = 'http://[::1]:4000';

let home: BoardWorld;

beforeEach(() => {
  home = new BoardWorld({ session: 'not-required' });
  vi.stubGlobal('fetch', home.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const storedList = (): { id: string; name: string; url: string }[] =>
  JSON.parse(localStorage.getItem('ab:servers') ?? '[]') as {
    id: string;
    name: string;
    url: string;
  }[];

const renderGated = (options: RenderOptions) =>
  renderApp({
    path: '/settings/machines',
    inspectKeys: async () => ({ status: 'locked', owner: 'owner', keyId: 'k' }),
    ...options,
  });

const openServers = async (user: UserEvent): Promise<HTMLElement> => {
  await screen.findByLabelText('Passphrase');
  await chooseFromAccountMenu(user, 'Servers…');
  return screen.findByRole('dialog', { name: 'Servers' });
};

const openAdd = async (user: UserEvent): Promise<HTMLElement> => {
  await user.click(await screen.findByRole('button', { name: 'Add server' }));
  return screen.findByRole('dialog', { name: 'Add server' });
};

const addButton = (dialog: HTMLElement): HTMLElement =>
  within(dialog).getByRole('button', { name: 'Add server' });

const rowOf = (name: string): HTMLElement => {
  const list = screen.getByRole('list', { name: 'Servers' });
  const row = within(list)
    .getAllByRole('listitem')
    .find((item) => within(item).queryByText(name) !== null);
  if (row === undefined) throw new Error(`no row for ${name}`);
  return row;
};

const withSecond = async (): Promise<{ registry: ServerRegistry; id: string }> => {
  const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
  const added = await registry.add({ name: 'Second', address: 'https://second.example' });
  if (!added.ok) throw new Error('the server was not added');
  return { registry, id: added.entry.id };
};

describe('adding a server', () => {
  it('[web-087] a blank name and an address breaking the rule are refused under their own field and nothing is saved', async () => {
    const { user } = renderGated({});
    await openServers(user);
    const dialog = await openAdd(user);
    const nameField = within(dialog).getByLabelText('Name');
    const addressField = within(dialog).getByLabelText('Address');

    await user.type(addressField, 'https://second.example');
    await user.click(addButton(dialog));
    const nameProblem = await within(dialog).findByRole('alert');
    expect(nameProblem).toHaveTextContent('Give the server a name.');
    expect(nameField).toBeInvalid();
    expect(nameField).toHaveAccessibleDescription('Give the server a name.');
    expect(addressField).toBeValid();
    expect(nameProblem.querySelector('svg')).not.toBeNull();

    await user.type(nameField, 'Second');
    await user.clear(addressField);
    await user.type(addressField, 'http://lan.example');
    await user.click(addButton(dialog));
    await waitFor(() => expect(addressField).toBeInvalid());
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(ADDRESS_RULE);
    expect(addressField).toHaveAccessibleDescription(ADDRESS_RULE);
    expect(nameField).toBeValid();

    expect(storedList()).toHaveLength(1);
  });

  it('[web-348] in a browser, Add refuses plain http on [::1] under Address and saves nothing', async () => {
    const { user } = renderGated({});
    await openServers(user);
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Name'), 'Loopback');
    await user.click(within(dialog).getByLabelText('Address'));
    await user.paste('http://[::1]:4000');
    await user.click(addButton(dialog));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(LOOPBACK_REFUSAL);
    expect(within(dialog).getByLabelText('Address')).toHaveAccessibleDescription(LOOPBACK_REFUSAL);
    expect(storedList()).toHaveLength(1);
  });

  it('[web-348] in a browser, Test refuses plain http on [::1] and sends no request', async () => {
    const fetched = vi.fn<(input: string | URL) => Promise<Response>>(
      async () => new Response(JSON.stringify(versionDocument())),
    );
    vi.stubGlobal('fetch', fetched);
    const { user } = renderGated({});
    await openServers(user);
    const dialog = await openAdd(user);
    await user.click(within(dialog).getByLabelText('Address'));
    await user.paste('http://[::1]:4000');

    await user.click(within(dialog).getByRole('button', { name: 'Test' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(LOOPBACK_REFUSAL);
    expect(within(dialog).queryByRole('status')).toBeNull();
    expect(fetched.mock.calls.filter(([url]) => String(url).includes('[::1]'))).toEqual([]);
  });

  it('[web-087] the rule sentence names [::1] only where a native bridge can reach it', () => {
    expect(addressProblemMessage('insecure', false)).toBe(ADDRESS_RULE);
    expect(addressProblemMessage('insecure', true)).toBe(WRAPPER_ADDRESS_RULE);
  });

  it('[web-087] inside a wrapper the dialog words the rule with [::1] and never reaches the bridge', async () => {
    const addServer = vi.fn(async () => null);
    const bridge = { ...nativeBridge(home), addServer };
    const { user } = renderGated({
      registry: createNativeRegistry(bridge),
      context: { pageOrigin: 'tauri://localhost', bridge },
    });
    await openServers(user);
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Name'), 'Second');
    await user.type(within(dialog).getByLabelText('Address'), 'http://example.test');
    await user.click(addButton(dialog));

    await waitFor(() => expect(within(dialog).getByLabelText('Address')).toBeInvalid());
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(WRAPPER_ADDRESS_RULE);
    expect(within(dialog).getByLabelText('Address')).toHaveAccessibleDescription(
      WRAPPER_ADDRESS_RULE,
    );
    expect(addServer).not.toHaveBeenCalled();
  });

  it('[web-087] an add that fails with no field shows an alert describing neither field', async () => {
    const inner = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const registry: ServerRegistry = {
      ...inner,
      add: async () => {
        throw new Error('');
      },
    };
    const { user } = renderGated({ registry });
    await openServers(user);
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Name'), 'Second');
    await user.type(within(dialog).getByLabelText('Address'), 'https://second.example');
    await user.click(addButton(dialog));

    const problem = await within(dialog).findByRole('alert');
    expect(problem).toHaveTextContent('The server was not added.');
    expect(within(dialog).getByLabelText('Name')).toHaveAccessibleDescription('');
    expect(within(dialog).getByLabelText('Address')).toHaveAccessibleDescription('');
    expect(within(dialog).getByLabelText('Name')).toBeValid();
    expect(within(dialog).getByLabelText('Address')).toBeValid();
  });

  it('[web-088] Test runs the handshake on the typed address, saves nothing and leaves Add available', async () => {
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        seen.push(String(input));
        return new Response(JSON.stringify(versionDocument()), { status: 200 });
      }),
    );
    const { user } = renderGated({});
    await openServers(user);
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Address'), 'https://second.example');

    await user.click(within(dialog).getByRole('button', { name: 'Test' }));

    expect(await within(dialog).findByRole('status')).toHaveTextContent('Up.');
    expect(seen).toContain('https://second.example/api/version');
    expect(storedList()).toHaveLength(1);
    expect(addButton(dialog)).toBeEnabled();
  });

  it('[web-088] Test names the problem of a server that cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 500 })),
    );
    const { user } = renderGated({});
    await openServers(user);
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Address'), 'https://second.example');
    await user.click(within(dialog).getByRole('button', { name: 'Test' }));
    expect(await within(dialog).findByRole('status', {}, { timeout: 15_000 })).toHaveTextContent(
      'The server answered with an error (500).',
    );
  }, 20_000);

  it('[web-089] an invalid address focuses Address and a successful add closes the form, clears notices and focuses Name on the next one', async () => {
    const { user } = renderGated({});
    await openServers(user);
    let dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Name'), 'Second');
    await user.type(within(dialog).getByLabelText('Address'), 'not an address');
    await user.click(addButton(dialog));
    await within(dialog).findByRole('alert');
    expect(within(dialog).getByLabelText('Address')).toHaveFocus();

    await user.clear(within(dialog).getByLabelText('Address'));
    await user.type(within(dialog).getByLabelText('Address'), 'https://second.example');
    await user.click(addButton(dialog));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add server' })).toBeNull());
    expect(storedList().map((entry) => entry.name)).toEqual(['localhost', 'Second']);

    dialog = await openAdd(user);
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    expect(within(dialog).getByLabelText('Address')).toHaveValue('');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await waitFor(() => expect(within(dialog).getByLabelText('Name')).toHaveFocus());
  });

  it('[web-089] a successful add clears the notices left by earlier actions', async () => {
    const { registry } = await withSecond();
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');
    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    await user.click(await within(row).findByRole('button', { name: /confirm/i }));
    await screen.findByText('Removed Second.');

    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Name'), 'Third');
    await user.type(within(dialog).getByLabelText('Address'), 'https://third.example');
    await user.click(addButton(dialog));

    await waitFor(() => expect(screen.queryByText('Removed Second.')).toBeNull());
  });

  it('[web-090] cancelling while the add is pending drops its late result and leaves a reopened form alone', async () => {
    const inner = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const registry: ServerRegistry = {
      ...inner,
      add: async (input) => {
        await gate;
        return inner.add(input);
      },
    };
    const { user } = renderGated({ registry });
    await openServers(user);
    let dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Name'), 'Second');
    await user.type(within(dialog).getByLabelText('Address'), 'https://second.example');
    await user.click(addButton(dialog));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add server' })).toBeNull());

    dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText('Name'), 'Typed again');
    await act(async () => {
      release();
      await gate;
    });

    expect(within(dialog).getByLabelText('Name')).toHaveValue('Typed again');
    expect(screen.getByRole('dialog', { name: 'Add server' })).toBeInTheDocument();
    await waitFor(() => expect(storedList()).toHaveLength(2));
  });

  it('[web-090] Escape closes only the add form and the servers dialog stays', async () => {
    const { user } = renderGated({});
    await openServers(user);
    await openAdd(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add server' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Servers' })).toBeInTheDocument();
  });

  it('[web-090] releasing a text-selection drag on the backdrop does not close the form but a click on it does', async () => {
    const { user } = renderGated({});
    await openServers(user);
    const dialog = await openAdd(user);
    const overlay = document.querySelectorAll('.mantine-Modal-overlay');
    const backdrop = overlay[overlay.length - 1] as HTMLElement;

    fireEvent.mouseDown(within(dialog).getByLabelText('Name'));
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(screen.getByRole('dialog', { name: 'Add server' })).toBeInTheDocument();

    fireEvent.mouseDown(backdrop);
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add server' })).toBeNull());
  });
});

describe('a server on [::1]', () => {
  it('[web-348] the browser registry accepts https and the page own origin, and refuses any other plain http', async () => {
    const registry = createBrowserRegistry({ pageOrigin: LOOPBACK_PAGE });
    expect(await registry.add({ name: 'Own', address: LOOPBACK_PAGE })).toMatchObject({ ok: true });
    expect(await registry.add({ name: 'Secure', address: 'https://[::1]:4000' })).toMatchObject({
      ok: true,
    });
    expect(await registry.add({ name: 'Other', address: 'http://[::1]:5000' })).toEqual({
      ok: false,
      problem: 'ipv6-loopback',
    });
    expect(storedList().map((entry) => entry.name)).toEqual(['[::1]:4000', 'Own', 'Secure']);
  });

  it('[web-348] Test on the page own origin goes ahead', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(versionDocument()), { status: 200 })),
    );
    const outcome = await testAddress(LOOPBACK_PAGE, { pageOrigin: LOOPBACK_PAGE, bridge: null });
    expect(outcome).toEqual({ kind: 'reported', message: 'Up.' });
  });

  it('[web-348] the native registry accepts http on [::1]', async () => {
    const entry = { id: 'native-1', name: 'Loopback', url: 'http://[::1]:4000/' };
    const addServer = vi.fn(async () => entry);
    const bridge = { kind: 'client-app', addServer } as unknown as RumoBridge;

    expect(
      await createNativeRegistry(bridge).add({ name: 'Loopback', address: 'http://[::1]:4000' }),
    ).toEqual({ ok: true, entry });
    expect(addServer).toHaveBeenCalledWith({ name: 'Loopback', address: 'http://[::1]:4000/' });
  });
});

describe("the two dialogs' buttons", () => {
  it("[web-135] the Servers dialog's Add server is outlined with an icon and the form's Add server is its one filled button", async () => {
    const { user } = renderGated({});
    const servers = await openServers(user);
    const open = within(servers).getByRole('button', { name: 'Add server' });
    expect(open).toHaveAttribute('data-variant', 'default');
    expect(open.querySelector('svg')).not.toBeNull();

    const form = await openAdd(user);
    const cancel = within(form).getByRole('button', { name: 'Cancel' });
    const test = within(form).getByRole('button', { name: 'Test' });
    const add = addButton(form);
    const filled = within(form)
      .getAllByRole('button')
      .filter((button) => !button.matches('.mantine-Modal-close'))
      .filter((button) => [null, 'filled'].includes(button.getAttribute('data-variant')));
    expect(filled).toEqual([add]);
    expect(cancel.querySelector('svg')).toBeNull();
    expect(test.querySelector('svg')).not.toBeNull();
    expect(add.querySelector('svg')).not.toBeNull();
  });
});

describe('the server list', () => {
  it('[web-093] renaming keeps the id, refuses a blank name with focus back on the input and Escape returns focus to Rename', async () => {
    const { registry, id } = await withSecond();
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');

    await user.click(within(row).getByRole('button', { name: 'Rename Second' }));
    expect(
      within(row)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel', 'Save']);
    const input = within(row).getByLabelText('New name for Second');
    await user.clear(input);
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    expect(within(row).getByText('Give the server a name.')).toBeInTheDocument();
    expect(input).toHaveFocus();

    await user.type(input, 'Renamed');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(within(row).getByRole('button', { name: 'Rename Second' })).toHaveFocus(),
    );
    expect(screen.getByRole('dialog', { name: 'Servers' })).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'Rename Second' }));
    const again = within(row).getByLabelText('New name for Second');
    await user.clear(again);
    await user.type(again, 'Renamed');
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(storedList().map((entry) => entry.name)).toContain('Renamed'));
    expect(storedList().find((entry) => entry.name === 'Renamed')?.id).toBe(id);
  });

  it('[web-312] a rename the registry cannot save shows under the field with the form open and clears when typing', async () => {
    const { registry } = await withSecond();
    vi.spyOn(registry, 'rename').mockRejectedValue(new Error('disk full'));
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');

    await user.click(within(row).getByRole('button', { name: 'Rename Second' }));
    const input = within(row).getByLabelText('New name for Second');
    await user.clear(input);
    await user.type(input, 'Renamed');
    await user.click(within(row).getByRole('button', { name: 'Save' }));

    expect(await within(row).findByText('The name could not be saved.')).toBeInTheDocument();
    expect(within(row).getByLabelText('New name for Second')).toHaveFocus();
    expect(within(row).getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();

    await user.type(input, 'x');
    expect(within(row).queryByText('The name could not be saved.')).toBeNull();
  });

  it("[web-135] a row's buttons read Remove, Rename, Test and Open, each with an icon, none filled and no row menu", async () => {
    const { registry } = await withSecond();
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');

    const buttons = within(row).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Remove Second',
      'Rename Second',
      'Test Second',
      'Open Second',
    ]);
    for (const button of buttons) {
      expect(button.querySelector('svg')).not.toBeNull();
      expect(button).not.toHaveAttribute('data-variant', 'filled');
    }
    expect(within(row).queryByRole('button', { name: /^actions/i })).toBeNull();
    expect(row).not.toHaveTextContent('⋯');
  });

  it('[web-094] a row offers no way to edit the address', async () => {
    const { registry } = await withSecond();
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');
    await user.click(within(row).getByRole('button', { name: 'Rename Second' }));
    expect(within(row).getAllByRole('textbox')).toHaveLength(1);
    expect(within(row).queryByLabelText(/address/i)).toBeNull();
  });

  it("[web-095] Remove is a danger button at the start of the row's actions, is confirmed in the row, disarms when focus leaves and deletes nothing until confirmed", async () => {
    const { registry } = await withSecond();
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');

    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    expect(
      within(row).getByText(
        'Remove Second? Its keys, drafts and cache on this device are deleted.',
      ),
    ).toBeInTheDocument();
    expect(
      within(row)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel', 'Remove']);
    expect(within(row).getByRole('button', { name: 'Confirm remove Second' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Cancel remove Second' })).toHaveFocus();
    expect(storedList()).toHaveLength(2);

    await user.click(within(row).getByRole('button', { name: 'Cancel remove Second' }));
    expect(within(row).queryByRole('button', { name: /^confirm remove/i })).toBeNull();
    await waitFor(() =>
      expect(within(row).getByRole('button', { name: 'Remove Second' })).toHaveFocus(),
    );
    expect(within(row).getAllByRole('button')).toHaveLength(4);

    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    act(() => screen.getByRole('button', { name: 'Add server' }).focus());
    await waitFor(() =>
      expect(within(row).queryByRole('button', { name: /^confirm/i })).toBeNull(),
    );
    expect(storedList()).toHaveLength(2);
  });

  it("[web-095] confirming Remove deletes that server's whole namespace and leaves the others", async () => {
    const { registry, id } = await withSecond();
    serverNamespace(id).local.set('draft:new', 'x');
    await serverNamespace(id).secrets.put('client-token', 'y');
    serverNamespace('kept').local.set('draft:new', 'z');
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');

    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    await user.click(await within(row).findByRole('button', { name: /confirm/i }));

    await waitFor(() => expect(storedList().map((entry) => entry.name)).toEqual(['localhost']));
    expect(serverNamespace(id).local.keys()).toEqual([]);
    expect((await indexedDB.databases()).map((database) => database.name)).not.toContain(
      `rumo:${id}`,
    );
    expect(serverNamespace('kept').local.get('draft:new')).toBe('z');
    expect(await screen.findByText('Removed Second.')).toBeInTheDocument();
  });

  it('[web-091] keeps the focus on the notice when the keyboard removes a server', async () => {
    const { registry } = await withSecond();
    const { user } = renderGated({ registry });
    await openServers(user);
    screen.getByRole('button', { name: 'Remove Second' }).focus();
    await user.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Confirm remove Second' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByText('Removed Second.');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Dismiss message 1' })).toHaveFocus(),
    );
  });

  const removeCurrentFromServersPage = async (
    press: (user: UserEvent, button: HTMLElement) => Promise<void>,
  ) => {
    const { registry } = await withSecond();
    const { user } = renderGated({
      registry,
      path: '/settings/servers',
      inspectKeys: async () => ({ status: 'unlocked', keys: await OWNER_KEYS }),
    });
    await screen.findByText('Current');
    const label = (await registry.list())[0]!.name;
    // The key check redraws the page once, which drops an armed removal.
    await waitFor(async () => {
      const remove = screen.queryByRole('button', { name: `Remove ${label}` });
      if (remove !== null) await press(user, remove);
      await press(user, screen.getByRole('button', { name: `Confirm remove ${label}` }));
    });
    return label;
  };

  it('[web-091] says once, in a success toast, that the current server was removed from the Servers page', async () => {
    const label = await removeCurrentFromServersPage((user, button) => user.click(button));
    const said = await screen.findByText(`Removed ${label}.`);
    expect(said.closest('.rumo-toasts')).not.toBeNull();
    expect(said.closest('[role]')).toHaveAttribute('role', 'status');
    expect(said.closest('[data-tone]')).toHaveAttribute('data-tone', 'ok');
    expect(screen.getAllByText(`Removed ${label}.`)).toHaveLength(1);
  });

  it('[web-091] moves the focus to Add server when the keyboard removes the current server', async () => {
    await removeCurrentFromServersPage(async (user, button) => {
      button.focus();
      await user.keyboard('{Enter}');
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add server' })).toHaveFocus());
  });

  it('[web-096] the list holds ids, names and addresses only, shows the full address on hover and an empty state when empty', async () => {
    const { registry } = await withSecond();
    const { user, unmount } = renderGated({ registry });
    await openServers(user);
    expect(screen.getByText('https://second.example')).toHaveAttribute(
      'title',
      'https://second.example/',
    );
    expect(storedList().map((entry) => Object.keys(entry).sort())).toEqual([
      ['id', 'name', 'url'],
      ['id', 'name', 'url'],
    ]);
    unmount();

    const empty: ServerRegistry = { ...registry, list: async () => [] };
    const second = renderGated({ registry: empty });
    await chooseFromAccountMenu(second.user, 'Servers…');
    expect(await screen.findByText(/No servers yet/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Servers' })).toBeNull();
  });

  it('[web-091] Test on a saved server reads Testing… while it runs and names the result', async () => {
    const { registry } = await withSecond();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        if (String(input).startsWith('https://second.example')) await gate;
        return new Response(JSON.stringify(versionDocument()), { status: 200 });
      }),
    );
    const { user } = renderGated({ registry, check: 'real' });
    await openServers(user);
    const row = rowOf('Second');
    await user.click(within(row).getByRole('button', { name: 'Test Second' }));
    expect(within(row).getByRole('button', { name: 'Test Second' })).toHaveTextContent('Testing…');
    expect(within(row).getByRole('button', { name: 'Test Second' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => expect(within(row).getByRole('status')).toHaveTextContent('Up.'));
  });

  it('[web-372] a second press on Test while it runs sends nothing and the button stays focusable', async () => {
    const { registry } = await withSecond();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetched = vi.fn(async (input: string | URL) => {
      if (String(input).startsWith('https://second.example')) await gate;
      return new Response(JSON.stringify(versionDocument()), { status: 200 });
    });
    vi.stubGlobal('fetch', fetched);
    const { user } = renderGated({ registry, check: 'real' });
    await openServers(user);
    const row = rowOf('Second');
    const test = within(row).getByRole('button', { name: 'Test Second' });

    await user.click(test);
    const sent = fetched.mock.calls.length;
    expect(test).toHaveAttribute('aria-disabled', 'true');
    expect(test).not.toBeDisabled();

    await user.click(test);
    expect(fetched.mock.calls.length).toBe(sent);

    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => expect(within(row).getByRole('status')).toHaveTextContent('Up.'));
    expect(test).not.toHaveAttribute('aria-disabled');
    expect(test).toHaveTextContent('Test');
  });

  it('[web-097] a message with Retry lists Dismiss before Retry, each with an icon', async () => {
    const inner = (await withSecond()).registry;
    const registry: ServerRegistry = {
      ...inner,
      remove: async () => {
        throw new Error('storage is locked');
      },
    };
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');
    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    await user.click(await within(row).findByRole('button', { name: /confirm/i }));

    const text = await screen.findByText("Couldn't delete the stored data of Second.");
    const message = text.closest('[role="alert"]') as HTMLElement;
    const buttons = within(message).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Dismiss', 'Retry']);
    for (const button of buttons) expect(button.querySelector('svg')).not.toBeNull();
  });

  it('[web-170] a removal shows as an ok status notice with Dismiss', async () => {
    const { registry } = await withSecond();
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');
    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    await user.click(await within(row).findByRole('button', { name: /confirm/i }));

    const text = await screen.findByText('Removed Second.');
    const message = text.closest('[role="status"]') as HTMLElement;
    expect(message).toHaveAttribute('data-tone', 'ok');
    expect(
      within(message)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Dismiss']);
  });

  it('[web-170] a failed deletion shows as a danger alert notice', async () => {
    const inner = (await withSecond()).registry;
    const registry: ServerRegistry = {
      ...inner,
      remove: async () => {
        throw new Error('storage is locked');
      },
    };
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');
    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    await user.click(await within(row).findByRole('button', { name: /confirm/i }));

    const text = await screen.findByText("Couldn't delete the stored data of Second.");
    const message = text.closest('[data-tone]') as HTMLElement;
    expect(message).toHaveAttribute('data-tone', 'danger');
    expect(message).toHaveAttribute('role', 'alert');
  });

  it('[web-231] a failed deletion then a successful Retry leaves only the removal as an ok notice', async () => {
    const inner = (await withSecond()).registry;
    let failing = true;
    const registry: ServerRegistry = {
      ...inner,
      remove: async (id) => {
        if (failing) throw new Error('storage is locked');
        return inner.remove(id);
      },
    };
    const { user } = renderGated({ registry });
    await openServers(user);
    const row = rowOf('Second');
    await user.click(within(row).getByRole('button', { name: 'Remove Second' }));
    await user.click(await within(row).findByRole('button', { name: /confirm/i }));
    const failure = await screen.findByText("Couldn't delete the stored data of Second.");

    failing = false;
    await user.click(
      within(failure.closest('[data-tone]') as HTMLElement).getByRole('button', { name: 'Retry' }),
    );

    const removed = await screen.findByText('Removed Second.');
    expect(removed.closest('[data-tone]')).toHaveAttribute('data-tone', 'ok');
    expect(screen.queryByText("Couldn't delete the stored data of Second.")).toBeNull();
    const dismiss = screen.getByRole('button', { name: 'Dismiss message 1' });
    expect(screen.getAllByRole('button', { name: /^Dismiss message/ })).toEqual([dismiss]);
    expect(dismiss).toHaveFocus();
  });

  it('[web-097] messages sit in one sticky panel at the top and every Dismiss has its own name', async () => {
    const { registry } = await withSecond();
    await registry.add({ name: 'Third', address: 'https://third.example' });
    const { user } = renderGated({ registry });
    await openServers(user);
    for (const name of ['Second', 'Third']) {
      const row = rowOf(name);
      await user.click(within(row).getByRole('button', { name: `Remove ${name}` }));
      await user.click(await within(row).findByRole('button', { name: /confirm/i }));
      await screen.findByText(`Removed ${name}.`);
    }
    const dismissers = screen.getAllByRole('button', { name: /^Dismiss message/ });
    expect(dismissers.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Dismiss message 1',
      'Dismiss message 2',
    ]);
    const panel = screen.getByText('Removed Second.').closest('[style*="sticky"]');
    expect(panel).not.toBeNull();
    await user.click(dismissers[0] as HTMLElement);
    expect(screen.queryByText('Removed Second.')).toBeNull();
  });
});

describe('the Servers page', () => {
  const openPage = async () => {
    const view = renderApp({ path: '/settings/servers' });
    await waitFor(() =>
      expect(screen.getByRole('list', { name: 'Servers' })).toHaveTextContent('Online'),
    );
    return view;
  };

  it('[web-538] lists the server as current with its state and how it is signed in', async () => {
    await openPage();
    const row = () => within(screen.getByRole('list', { name: 'Servers' })).getByRole('listitem');
    await waitFor(() => expect(row()).toHaveTextContent('Online'));
    expect(row()).toHaveTextContent('Current');
    expect(row()).toHaveTextContent('No sign-in needed');
  });

  it('[web-538] adds, renames, tests and removes a server', async () => {
    const { user } = await openPage();
    const add = await openAdd(user);
    await user.type(within(add).getByLabelText('Name'), 'Server B');
    await user.type(within(add).getByLabelText('Address'), B_ORIGIN);
    await user.click(addButton(add));
    await waitFor(() => expect(storedList().map((entry) => entry.name)).toContain('Server B'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const added = await waitFor(() => rowOf('Server B'));
    expect(added).not.toHaveTextContent('Current');
    await user.click(within(added).getByRole('button', { name: 'Rename Server B' }));
    await user.clear(within(added).getByLabelText('New name for Server B'));
    await user.type(within(added).getByLabelText('New name for Server B'), 'Spare{Enter}');
    await waitFor(() => expect(storedList().map((entry) => entry.name)).toContain('Spare'));

    await user.click(within(rowOf('Spare')).getByRole('button', { name: 'Test Spare' }));
    expect(await within(rowOf('Spare')).findByRole('status')).toBeInTheDocument();

    await user.click(within(rowOf('Spare')).getByRole('button', { name: 'Remove Spare' }));
    await user.click(within(rowOf('Spare')).getByRole('button', { name: 'Confirm remove Spare' }));
    expect(await screen.findByText('Removed Spare.')).toBeInTheDocument();
    expect(storedList().map((entry) => entry.name)).not.toContain('Spare');
    await user.click(screen.getByRole('button', { name: 'Dismiss message 1' }));
    expect(screen.getByRole('button', { name: 'Add server' })).toHaveFocus();
  });

  it('[web-538] Open goes to the board of that server', async () => {
    const { user, router } = await openPage();
    const name = storedList()[0]?.name as string;
    await user.click(await screen.findByRole('button', { name: `Open ${name}` }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});

describe('several servers on one board', () => {
  interface Setup {
    readonly user: UserEvent;
    readonly b: BoardWorld;
    readonly bId: string;
  }

  const openTwo = async (
    options: {
      readonly b?: BoardWorld;
      readonly a?: BoardWorld;
      readonly inspect?: (serverId: string, bId: string) => 'unlocked' | 'locked';
      readonly path?: string;
    } = {},
  ): Promise<Setup> => {
    const a = options.a ?? home;
    const b = options.b ?? new BoardWorld({ session: 'not-required' });
    const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
    if (!added.ok) throw new Error('the server was not added');
    const bId = added.entry.id;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL, init?: RequestInit) =>
        (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? b : a).fetch(input, init),
      ),
    );
    const check: ConnectionCheck = async (server, transport) =>
      (server.id === bId ? b : a).check(server, transport);
    const inspect: KeyInspector = async (input) =>
      options.inspect?.(input.serverId, bId) === 'locked'
        ? { status: 'locked', owner: 'owner', keyId: 'k' }
        : alreadyUnlocked(input);
    const view = renderApp({
      registry,
      check,
      inspectKeys: inspect,
      clock: frozenClock,
      ...(options.path === undefined ? {} : { path: options.path }),
    });
    return { user: view.user, b, bId };
  };

  it('[web-538] names who is signed in on the current server only', async () => {
    const signedIn: ConnectionCheck = async () => ({
      state: 'up',
      server: serverVersion({ session: 'valid' }),
    });
    const b = new BoardWorld({ session: 'not-required' });
    Object.assign(home, { check: signedIn });
    Object.assign(b, { check: signedIn });
    await openTwo({ b, path: '/settings/servers' });

    const rows = () =>
      within(screen.getByRole('list', { name: 'Servers' })).getAllByRole('listitem');
    await waitFor(() => expect(rows()[0]).toHaveTextContent('Signed in as owner'));
    expect(rows()[1]).toHaveTextContent('Signed in');
    expect(rows()[1]).not.toHaveTextContent('Signed in as');
  });

  it('[web-004] the Lock card promises no pending changes when there are several servers', async () => {
    await openTwo({ path: '/settings/encryption' });

    expect(
      await screen.findByText(
        "Lock removes this server's key, cached data and drafts from this device.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/pending changes/)).toBeNull();
  });

  it('[web-086] the board shows the tasks of several servers together, each card naming its server', async () => {
    await home.seed({ id: 'a1', title: 'Task on A', status: 'todo' });
    const b = new BoardWorld({ session: 'not-required' });
    await b.seed({ id: 'b1', title: 'Task on B', status: 'todo' });
    await openTwo({ b });

    const cardA = (await screen.findByRole('link', { name: 'Task on A' })).closest('article');
    const cardB = (await screen.findByRole('link', { name: 'Task on B' })).closest('article');
    expect(cardA).toHaveTextContent('localhost');
    expect(cardB).toHaveTextContent('Server B');
  });

  it('[web-086] the Server column shows one server at a time and All servers brings both back', async () => {
    await home.seed({ id: 'a1', title: 'Task on A', status: 'todo' });
    const b = new BoardWorld({ session: 'not-required' });
    await b.seed({ id: 'b1', title: 'Task on B', status: 'todo' });
    const { user } = await openTwo({ b });
    await screen.findByRole('link', { name: 'Task on B' });

    await chooseServer(user, 'Server B');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Task on A' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Task on B' })).toBeInTheDocument();
    await chooseServer(user, 'All servers');
    expect(await screen.findByRole('link', { name: 'Task on A' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Task on B' })).toBeInTheDocument();
  });

  it('[web-085] each server has its own sign-in state: one board shows while another asks for its passphrase', async () => {
    await home.seed({ id: 'a1', title: 'Task on A', status: 'todo' });
    await openTwo({ inspect: (serverId, bId) => (serverId === bId ? 'locked' : 'unlocked') });

    expect(await screen.findByLabelText(/passphrase/i)).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Task on A' })).toBeInTheDocument();
  });

  it('[web-086] the Project column groups the projects by server and choosing one opens that server', async () => {
    const a = new ProjectsWorld({ session: 'not-required' });
    const b = new ProjectsWorld({ session: 'not-required' });
    a.features = ['projects'];
    b.features = ['projects'];
    await a.seedProjects([
      { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
      { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    ]);
    await b.seedProjects([
      { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
      { id: PROJECT_BRAVO, name: 'Bravo', icon: null, isDefault: false },
    ]);
    await a.seed({ id: 'a1', title: 'Task on A', status: 'todo' });
    await b.seed({
      id: 'b1',
      title: 'Task on B',
      status: 'todo',
      overrides: { projectId: PROJECT_BRAVO },
    });
    const { user } = await openTwo({ a, b });

    const menu = await openScope(user);
    const groupA = await within(menu).findByRole('group', { name: 'localhost' });
    const groupB = await within(menu).findByRole('group', { name: 'Server B' });
    expect(
      await within(groupA).findByRole('button', { name: rowNamed('Alpha') }),
    ).toBeInTheDocument();
    expect(
      await within(groupB).findByRole('button', { name: rowNamed('Bravo') }),
    ).toBeInTheDocument();
    expect(within(groupA).queryByRole('button', { name: rowNamed('Bravo') })).toBeNull();

    await user.click(within(groupB).getByRole('button', { name: rowNamed('Bravo') }));
    expect(await screen.findByRole('link', { name: 'Task on B' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Task on A' })).toBeNull());
  });

  it('[web-085] two entries holding a task with the same id show two cards', async () => {
    await home.seed({ id: 'same', title: 'Task on A', status: 'todo' });
    const b = new BoardWorld({ session: 'not-required' });
    await b.seed({ id: 'same', title: 'Task on B', status: 'todo' });
    await openTwo({ b });
    await screen.findByRole('link', { name: 'Task on B' });
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });
});

describe('how a server row is signed in', () => {
  const up = (overrides: Record<string, unknown>) =>
    ({ state: 'up', server: serverVersion(overrides) }) as const;
  const paired = { signIn: [], requestSignature: true, scheduling: true, feeds: true };

  it.each([
    ['a named session', up({ session: 'valid' }), 'Ada', 'Signed in as Ada'],
    ['a session with no name', up({ session: 'valid' }), null, 'Signed in'],
    ['pairing alone', up({ modules: paired }), 'Ada', 'Paired, no sign-in'],
    ['neither', up({}), 'Ada', 'No sign-in needed'],
    [
      'a server that is not up',
      { state: 'needs-pairing', server: serverVersion({ modules: paired }) } as const,
      null,
      null,
    ],
  ])('[web-538] %s', (_case, view, name, line) => {
    expect(signInWord(view, name)).toBe(line);
  });
});
