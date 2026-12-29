import { decodeDataKey, deriveKeys } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { PASSPHRASE, PagesWorld, REISSUED_TOKEN, TOKEN } from './pages-world.js';
import { openMachine, openSettings, rowOf, toastOf } from './page-helpers.js';
import { NAME_INVALID } from '../src/machines/index.js';
import { renderApp } from './render.js';

let world: PagesWorld;

const render = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: '/settings/machines', check: world.check, clock: frozenClock });
};

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['machine-grant', 'feeds', 'shared-agents'];
  world.machines = [
    { name: 'laptop', clientStatus: 'current' },
    { name: 'old-box', clientStatus: 'outdated' },
    { name: 'gone', clientStatus: 'current', revokedAt: '2026-11-24T12:00:00.000Z' },
  ];
  world.usageTexts.set('laptop', JSON.stringify({ sessions: 7, tokens: 12345 }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Settings › Machines', () => {
  it('[web-069] lists machines as links to their page, with a CLI word only when it is not current', async () => {
    const { user } = render();
    await openSettings(user, 'Machines');
    const laptop = within(await rowOf('laptop'));
    expect(laptop.getByRole('link')).toHaveAttribute('href', '/settings/machines/laptop');
    expect(laptop.queryByText(/^CLI current/)).not.toBeInTheDocument();
    expect(within(await rowOf('old-box')).getByText('CLI outdated')).toBeInTheDocument();
  });

  it('[web-639] lists a revoked machine last, with the day it was revoked, and its page offers a new token and no way to revoke', async () => {
    const { user } = render();
    await openSettings(user, 'Machines');
    const row = await rowOf('gone');
    expect(row).toHaveTextContent(/Revoked .*Nov.*Never seen/);
    expect(row).not.toHaveTextContent('Added');
    expect(row.parentElement?.lastElementChild).toBe(row);

    await user.click(within(row).getByRole('link', { name: 'gone' }));

    expect(await screen.findByRole('heading', { level: 1, name: /^gone/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'gone is refused until it is issued a new token.',
    );
    expect(screen.getByText(/^Revoked .*Nov/)).toBeInTheDocument();
    expect(screen.getByText('The feeds of gone cannot be read here.')).toBeInTheDocument();
    expect(screen.getByText('No CLI reported yet')).toBeInTheDocument();
    expect(screen.queryByText(/^CLI /)).not.toBeInTheDocument();
    expect(screen.queryByText(/rumo dirs add/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reissue token' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revoke machine' })).not.toBeInTheDocument();
    const grant = screen.getByRole('switch', { name: 'gone may act as me' });
    expect(grant).toHaveAccessibleDescription('gone is revoked');
    await user.click(grant);
    expect(grant).not.toBeChecked();
  });

  it('[web-538] the machines page holds no Servers section, which has its own page', async () => {
    const { user } = render();
    await openSettings(user, 'Machines');
    await rowOf('laptop');
    expect(screen.queryByRole('region', { name: 'Servers' })).toBeNull();
    await openSettings(user, 'Servers');
    expect(await screen.findByRole('list', { name: 'Servers' })).toBeInTheDocument();
  });

  it('[web-069] a row holds no action control and Add machine is outlined', async () => {
    const { user } = render();
    await openSettings(user, 'Machines');
    const row = await rowOf('laptop');
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(within(row).queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add machine' })).toHaveAttribute(
      'data-variant',
      'default',
    );
  });

  it('[web-069] adds a machine and shows its token and data key once', async () => {
    const setup = await world.seedKeySetup();
    const { user } = render();
    await openSettings(user, 'Machines');
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Name'), 'build-1');
    await user.type(dialog.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(dialog.getByRole('button', { name: 'Add machine' }));

    expect(await dialog.findByText(TOKEN)).toBeInTheDocument();
    const shown = screen.getByRole('dialog').textContent ?? '';
    const dataKey = /abk1_[A-Za-z0-9_-]{43}/.exec(shown)?.[0] ?? '';
    expect((await deriveKeys(decodeDataKey(dataKey), world.owner)).keyId).toBe(setup.keyId);
    expect(world.issued).toEqual(['build-1']);

    await user.click(dialog.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(TOKEN)).not.toBeInTheDocument();
    expect(screen.queryByText(dataKey)).not.toBeInTheDocument();
    expect(await rowOf('build-1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add machine' }));
    expect(screen.getByRole('dialog')).not.toHaveTextContent(TOKEN);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(dataKey);
  });

  it('[web-266] the token screen sends the Mac that runs the server to Connect worker before the rumo init line', async () => {
    await world.seedKeySetup();
    const { user } = render();
    await openSettings(user, 'Machines');
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Name'), 'build-1');
    await user.type(dialog.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(dialog.getByRole('button', { name: 'Add machine' }));

    const server = await dialog.findByText('On the Mac that runs the server');
    const another = dialog.getByText('On another computer');
    expect(server.parentElement).toHaveTextContent('choose Connect worker…, paste both');
    expect(server.compareDocumentPosition(another) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(another.parentElement).toHaveTextContent('rumo init --url');
  });

  it('[web-069] a name with spaces shows the field error and keeps Add machine disabled until it is fixed', async () => {
    await world.seedKeySetup();
    const { user } = render();
    await openSettings(user, 'Machines');
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));
    const dialog = within(await screen.findByRole('dialog'));
    const submit = dialog.getByRole('button', { name: 'Add machine' });
    await user.type(dialog.getByLabelText('Passphrase'), PASSPHRASE);
    expect(dialog.queryByText(NAME_INVALID)).not.toBeInTheDocument();
    expect(submit).toBeDisabled();

    await user.type(dialog.getByLabelText('Name'), 'Nex MBP M5');
    expect(dialog.getByText(NAME_INVALID)).toBeInTheDocument();
    expect(submit).toBeDisabled();

    await user.clear(dialog.getByLabelText('Name'));
    expect(dialog.queryByText(NAME_INVALID)).not.toBeInTheDocument();
    await user.type(dialog.getByLabelText('Name'), 'nex');
    expect(dialog.queryByText(NAME_INVALID)).not.toBeInTheDocument();
    expect(submit).toBeEnabled();
  });

  it('[web-069] a refused issue shows the alert in the dialog with a brief toast and clears the line on edit', async () => {
    await world.seedKeySetup();
    world.failing.add('issue');
    const { user } = render();
    await openSettings(user, 'Machines');
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Name'), 'nex');
    await user.type(dialog.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(dialog.getByRole('button', { name: 'Add machine' }));

    const line = await dialog.findByRole('alert');
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    const sentence = 'The machine could not be added. The server could not finish the request.';
    expect(line).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);

    await user.type(dialog.getByLabelText('Name'), '2');
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toEqual([toastOf()]);
  });

  it('[web-230] a wrong passphrase issues nothing and shows its line with no toast', async () => {
    await world.seedKeySetup();
    const { user } = render();
    await openSettings(user, 'Machines');
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Name'), 'build-1');
    await user.type(dialog.getByLabelText('Passphrase'), 'not the passphrase');
    await user.click(dialog.getByRole('button', { name: 'Add machine' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent('Wrong passphrase.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(world.issued).toEqual([]);
  });

  it('[web-069] re-issuing shows a new token for the same machine', async () => {
    await world.seedKeySetup();
    const { user } = render();
    await openMachine(user, 'laptop');
    await user.click(screen.getByRole('button', { name: 'Reissue token' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Reissue token for laptop?' }));
    await user.type(dialog.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(dialog.getByRole('button', { name: 'Reissue token' }));

    expect(await dialog.findByText(REISSUED_TOKEN)).toBeInTheDocument();
    expect(world.issued).toEqual(['laptop']);
  });

  it('[web-310] a refused reissue says the token could not be reissued', async () => {
    await world.seedKeySetup();
    world.failing.add('issue');
    const { user } = render();
    await openMachine(user, 'laptop');
    await user.click(screen.getByRole('button', { name: 'Reissue token' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Reissue token for laptop?' }));
    await user.type(dialog.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(dialog.getByRole('button', { name: 'Reissue token' }));

    const sentence = 'The token could not be reissued. The server could not finish the request.';
    expect(await dialog.findByRole('alert')).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-069] revoking asks first and then lists the machine as revoked', async () => {
    const { user } = render();
    await openMachine(user, 'old-box');
    await user.click(screen.getByRole('button', { name: 'Revoke machine' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(world.revoked).toEqual([]);
    await user.click(dialog.getByRole('button', { name: 'Revoke machine' }));

    await screen.findByRole('table', { name: 'Machines' });
    expect(within(await rowOf('old-box')).getByText(/^Revoked /)).toBeInTheDocument();
    expect(world.revoked).toEqual(['old-box']);
  });

  it('[web-105] shows each machine grant off by default and toggles it', async () => {
    world.grants.add('old-box');
    const { user } = render();
    await openMachine(user, 'laptop');
    const laptop = await screen.findByRole('switch', { name: 'laptop may act as me' });
    expect(laptop).not.toBeChecked();
    await user.click(laptop);
    await waitFor(() => expect(world.grants.has('laptop')).toBe(true));

    await openMachine(user, 'old-box');
    const oldBox = await screen.findByRole('switch', { name: 'old-box may act as me' });
    expect(oldBox).toBeChecked();
    await user.click(oldBox);
    await waitFor(() => expect(world.grants.has('old-box')).toBe(false));
  });

  it('[web-105] offers no grant toggle when the server has no machine grants', async () => {
    world.features = [];
    const { user } = render();
    await openMachine(user, 'laptop');
    await screen.findByRole('region', { name: 'Status' });
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});

describe('Settings › Machines load failure', () => {
  it('[web-119] a machine list that fails to load says so and loads again on retry', async () => {
    world.failing.add('machines');
    const { user } = render();
    await openSettings(user, 'Machines');
    expect(await screen.findByRole('alert')).toHaveTextContent('The machines could not be loaded.');

    world.failing.delete('machines');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await rowOf('laptop')).toBeInTheDocument();
  });
});

describe('Settings › Agents', () => {
  it('[web-071] lists the shared agents read only', async () => {
    world.sharedAgents = {
      version: 2,
      text: JSON.stringify({
        agents: [
          { name: 'reviewer', description: 'Reviews a change', model: 'opus', tools: ['Read'] },
          { name: 'planner' },
        ],
      }),
    };
    const { user } = render();
    await openSettings(user, 'Agents');
    const list = await screen.findByRole('list', { name: 'Shared agents' });
    await within(list).findByText('reviewer');
    expect(within(list).getByText('Reviews a change')).toBeInTheDocument();
    const facts = within(within(list).getByText('reviewer').closest('li') as HTMLElement);
    expect(facts.getByText('Model').nextElementSibling).toHaveTextContent('opus');
    expect(facts.getByText('Tools').nextElementSibling).toHaveTextContent('Read');
    expect(within(list).getByText('planner')).toBeInTheDocument();
    const panel = screen.getByRole('main');
    expect(within(panel).queryByRole('button')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('[web-071] says so when nothing was pushed or the server has none', async () => {
    const { user } = render();
    await openSettings(user, 'Agents');
    expect(await screen.findByText('No shared agents have been pushed yet.')).toBeInTheDocument();
  });

  it('[web-119] shared agents that cannot be read say so and load again on retry', async () => {
    world.sharedAgents = { version: 2, text: JSON.stringify({ agents: [{ name: 'reviewer' }] }) };
    world.failing.add('shared-agents');
    const { user } = render();
    await openSettings(user, 'Agents');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The shared agents could not be read.',
    );

    world.failing.delete('shared-agents');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('reviewer')).toBeInTheDocument();
  });

  it('[web-071] says so when the server stores no shared agents', async () => {
    world.features = [];
    const { user } = render();
    await openSettings(user, 'Agents');
    expect(
      await screen.findByText('This server does not offer shared agents.'),
    ).toBeInTheDocument();
  });
});
