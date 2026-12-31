import { act, screen, waitFor, within } from '@testing-library/react';
import { listClientSchedulesRoute } from '@rumo/contract';
import type { DataRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FROZEN_NOW, frozenClock, isoAt, minutes } from './board-world.js';
import { inPlace, rowOf, toastOf } from './page-helpers.js';
import { PASSPHRASE, PagesWorld } from './pages-world.js';
import { media } from './setup.js';
import {
  MACHINE_NOT_IN_APP,
  NAME_HELP,
  PASSPHRASE_HELP,
  REISSUE_NOT_IN_APP,
} from '../src/machines/index.js';
import { nativeBridge } from './fake-board.js';
import { renderApp } from './render.js';
import { column, openScope, pickRow } from './scope.js';
import { openTwoServers } from './two-servers.js';
import { DIRECTORY_REPO, PROJECT_HOME, PROJECT_WORK } from './task-world.js';

const DOTFILES = '33333333-3333-4333-8333-333333333334';
const LAPTOP_CODE = '33333333-3333-4333-8333-333333333335';
const NIGHTLY = '66666666-6666-4666-8666-666666666661';

let world: PagesWorld;
let router: DataRouter;

const location = (): string => {
  const { pathname, search } = router.state.location;
  return `${pathname}${search}`;
};

const render = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({ path, check: world.check, clock: frozenClock });
  router = view.router;
  return view;
};

const feedsOf = (...names: string[]): string =>
  JSON.stringify({
    feeds: names.map((name) => ({
      id: Buffer.from(name).toString('hex').slice(0, 16).padEnd(16, '0'),
      name,
      status: 'idle',
      paused: false,
    })),
  });

beforeEach(async () => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = [
    'schedules',
    'projects',
    'feeds',
    'directories',
    'machine-presence',
    'machine-grant',
  ];
  world.onlineWithinSeconds = 270;
  world.projects = [
    { id: PROJECT_HOME, name: 'Home' },
    { id: PROJECT_WORK, name: 'Work' },
  ];
  world.machines = [
    {
      name: 'mac-mini',
      clientStatus: 'current',
      clientVersion: '0.4.2',
      lastSeenAt: isoAt(-minutes(1)),
      usage: null,
    },
    {
      name: 'laptop',
      clientStatus: 'outdated',
      clientVersion: '0.3.9',
      lastSeenAt: isoAt(-minutes(180)),
    },
    { name: 'ci-box', clientStatus: 'unknown', lastSeenAt: null },
  ];
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/rumo', machine: 'mac-mini', repo: 'github.com/acme/rumo' },
    { id: DOTFILES, path: '/work/dotfiles', machine: 'mac-mini' },
    { id: LAPTOP_CODE, path: '/code/rumo', machine: 'laptop' },
  ];
  await world.seedSchedule({
    id: NIGHTLY,
    title: 'Nightly audit',
    machine: 'mac-mini',
    directoryId: DIRECTORY_REPO,
  });
  world.feedMachines.push({ name: 'mac-mini', text: feedsOf('github-issues'), requests: [] });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the machine page status', () => {
  it('[web-118] an online machine shows Online, its CLI, the grant and when it was added', async () => {
    render('/settings/machines/mac-mini');

    const status = within(await screen.findByRole('region', { name: 'Status' }));
    expect(status.getByText('Online')).toBeInTheDocument();
    expect(status.getByText('Last seen 1 min ago')).toBeInTheDocument();
    expect(status.getByText('CLI current')).toBeInTheDocument();
    expect(status.getByText('Version 0.4.2')).toBeInTheDocument();
    expect(status.getByRole('switch', { name: 'mac-mini may act as me' })).not.toBeChecked();
    expect(screen.queryByText(/has not checked in/)).not.toBeInTheDocument();
  });

  it('[web-697] a machine whose worker is stopped shows Stopped, since when, and one notice', async () => {
    world.features = [...world.features, 'stopped-workers'];
    world.stoppedWorkers = [{ name: 'laptop', reason: 'crash', since: isoAt(-minutes(360)) }];
    render('/settings/machines/laptop');

    const status = within(await screen.findByRole('region', { name: 'Status' }));
    expect(status.getByText('Stopped')).toBeInTheDocument();
    expect(status.getByText('Stopped 6 h ago')).toBeInTheDocument();
    expect(
      screen.getByText(
        'laptop is stopped: it exits when it starts. Tasks that run there wait until it is back.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/has not checked in/)).toBeNull();
    expect(screen.queryByText(/offline/i)).toBeNull();
  });

  it('[web-118] an offline machine with an outdated CLI explains what waits and what to update', async () => {
    render('/settings/machines/laptop');

    expect(
      await screen.findByText(
        "laptop has not checked in within the server's online window (last seen 3 h ago). Pause, Run now and new tasks pinned to it wait until it does.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('CLI 0.3.9 is outdated. Update the CLI on laptop.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Warning' })).toBeInTheDocument();
    expect(screen.getAllByText('Offline').length).toBeGreaterThan(0);
  });

  it('[web-118] an incompatible CLI marks the notice as an error, and an offline machine as a warning', async () => {
    world.machines = [
      { name: 'mac-mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(180)) },
      { name: 'laptop', clientStatus: 'incompatible', lastSeenAt: isoAt(-minutes(1)) },
    ];
    const first = render('/settings/machines/laptop');
    expect(await screen.findByRole('img', { name: 'Error' })).toBeInTheDocument();
    first.unmount();

    render('/settings/machines/mac-mini');
    expect(await screen.findByText(/has not checked in/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Warning' })).toBeInTheDocument();
  });

  it('[web-578] says a usage window at 90% or more is near the limit', async () => {
    world.usageTexts.set(
      'mac-mini',
      JSON.stringify({
        held: 0,
        windows: {
          fiveHour: { percent: 89, resetsAt: isoAt(minutes(180)) },
          sevenDay: { percent: 90, resetsAt: isoAt(minutes(180)) },
        },
      }),
    );
    render('/settings/machines/mac-mini');

    const list = await screen.findByRole('list', { name: 'Usage' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).not.toHaveTextContent('near the limit');
    expect(second).toHaveTextContent('Weekly 90% near the limit');
  });

  it('[web-578] says a window the machine reports as reached has reached its limit, below 90% too', async () => {
    world.usageTexts.set(
      'mac-mini',
      JSON.stringify({
        held: 1,
        reached: ['fiveHour'],
        windows: {
          fiveHour: { percent: 85, resetsAt: isoAt(minutes(180)) },
          sevenDay: { percent: 40, resetsAt: isoAt(minutes(180)) },
        },
      }),
    );
    render('/settings/machines/mac-mini');

    const list = await screen.findByRole('list', { name: 'Usage' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('5-hour 85% limit reached');
    expect(second).not.toHaveTextContent(/limit/);
  });

  it('[web-118] a machine never seen reads Never seen and has no directories to list', async () => {
    render('/settings/machines/ci-box');

    expect((await screen.findAllByText('Never seen')).length).toBeGreaterThan(0);
    expect(await screen.findByText('This machine reports no directories yet.')).toBeInTheDocument();
    expect(
      await screen.findByText(
        'No schedule is pinned to this machine. Unpinned schedules run on any machine.',
      ),
    ).toBeInTheDocument();
  });

  it('[web-118] without the presence feature the status says when it was last seen and names no state', async () => {
    world.features = world.features.filter((feature) => feature !== 'machine-presence');
    render('/settings/machines/mac-mini');

    const status = within(await screen.findByRole('region', { name: 'Status' }));
    expect(await status.findByText('Last seen 1 min ago')).toBeInTheDocument();
    expect(status.queryByText('Online')).not.toBeInTheDocument();
    expect(status.queryByText('Offline')).not.toBeInTheDocument();
  });

  it('[web-118] a name that is not a machine says so and links back to Machines', async () => {
    render('/settings/machines/nowhere');

    expect(await screen.findByText('No machine named nowhere.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Machines' })).toHaveAttribute(
      'href',
      '/settings/machines',
    );
  });
});

describe('the machine page load failures', () => {
  it('[web-232] a machine list that could not be loaded shows a danger notice with Try again, which loads the page', async () => {
    world.failing.add('machines');
    const { user } = render('/settings/machines/mac-mini');

    const sentence = await screen.findByText('The machines could not be loaded.');
    expect(sentence.closest('[data-tone]')).toHaveAttribute('data-tone', 'danger');
    world.failing.delete('machines');
    await user.click(
      within(sentence.closest('[data-tone]') as HTMLElement).getByRole('button', {
        name: 'Try again',
      }),
    );

    expect(await screen.findByRole('region', { name: 'Status' })).toBeInTheDocument();
    expect(screen.queryByText('The machines could not be loaded.')).not.toBeInTheDocument();
  });

  it('[web-232] a directories list that could not be loaded shows a danger notice with Try again, which loads it', async () => {
    world.failing.add('directories-list');
    const { user } = render('/settings/machines/mac-mini');

    const sentence = await screen.findByText('The directories could not be loaded.');
    expect(sentence.closest('[data-tone]')).toHaveAttribute('data-tone', 'danger');
    world.failing.delete('directories-list');
    await user.click(
      within(sentence.closest('[data-tone]') as HTMLElement).getByRole('button', {
        name: 'Try again',
      }),
    );

    expect(await screen.findByText('/work/rumo')).toBeInTheDocument();
    expect(screen.queryByText('The directories could not be loaded.')).not.toBeInTheDocument();
  });

  it('[web-624] drops a directory removed elsewhere within a minute, with no change event', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render('/settings/machines/mac-mini');
    expect(await screen.findByText('/work/dotfiles')).toBeInTheDocument();

    world.directories = world.directories.filter((directory) => directory.id !== DOTFILES);
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));

    await waitFor(() => expect(screen.queryByText('/work/dotfiles')).not.toBeInTheDocument());
  });
});

describe('the machine page directories', () => {
  it('[web-277] an empty machine says how to declare a folder on it, with no link to a project page', async () => {
    render('/settings/machines/ci-box');

    const note = await screen.findByText(/Declare one on this machine/);
    expect(within(note).getByText('rumo dirs add').tagName).toBe('CODE');
    expect(note).toHaveTextContent('choose Folders… in its menu-bar menu');
    expect(within(note).queryByRole('link')).toBeNull();
    expect(screen.queryByRole('link', { name: /Settings › Projects/ })).toBeNull();
  });

  it('[web-118] lists each folder with its repository and project', async () => {
    render('/settings/machines/mac-mini');

    const table = within(await screen.findByRole('table'));
    expect(await table.findByText('/work/rumo')).toBeInTheDocument();
    expect(table.getByText('github.com/acme/rumo')).toBeInTheDocument();
    expect(table.getAllByRole('combobox', { name: /^Project of / })).toHaveLength(2);
    expect(table.queryByText('/code/rumo')).not.toBeInTheDocument();
  });

  it('[web-118] picking another project moves the folder and confirms it', async () => {
    const { user } = render('/settings/machines/mac-mini');
    await user.click(await screen.findByRole('combobox', { name: 'Project of /work/rumo: Home' }));
    await user.click(await screen.findByRole('option', { name: 'Work' }));

    await waitFor(() =>
      expect(world.directoryMoves).toEqual([{ id: DIRECTORY_REPO, projectId: PROJECT_WORK }]),
    );
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('[web-118] a folder in use asks first and then moves it with its tasks and schedules', async () => {
    world.directoryUse.set(DIRECTORY_REPO, 'tasks');
    const { user } = render('/settings/machines/mac-mini');
    await user.click(await screen.findByRole('combobox', { name: 'Project of /work/rumo: Home' }));
    await user.click(await screen.findByRole('option', { name: 'Work' }));

    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Move /work/rumo to Work?')).toBeInTheDocument();
    expect(world.directoryMoves).toHaveLength(1);
    await user.click(dialog.getByRole('button', { name: 'Move with them' }));

    await waitFor(() => expect(world.directoryMoves).toHaveLength(2));
    expect(world.directoryMoves[1]).toEqual({
      id: DIRECTORY_REPO,
      projectId: PROJECT_WORK,
      withUsers: true,
    });
  });

  it('[web-118] a folder with a running task stays put and says when it can move', async () => {
    world.directoryUse.set(DIRECTORY_REPO, 'running');
    const { user } = render('/settings/machines/mac-mini');
    await user.click(await screen.findByRole('combobox', { name: 'Project of /work/rumo: Home' }));
    await user.click(await screen.findByRole('option', { name: 'Work' }));

    expect(
      await inPlace('A task in this folder is running. Move it when the task ends.'),
    ).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(
      'A task in this folder is running. Move it when the task ends.',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('the machine page feeds and schedules', () => {
  it('[web-118] [web-346] shows only this machine feeds, with no machine heading, and their request failure inline', async () => {
    world.feedMachines.push({ name: 'laptop', text: feedsOf('linear-inbox'), requests: [] });
    world.failing.add('feed-request');
    const { user } = render('/settings/machines/mac-mini');

    const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);
    expect(screen.queryByText('linear-inbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'mac-mini', level: 3 })).not.toBeInTheDocument();

    await user.click(row.getByRole('button', { name: /^Run now / }));
    expect(await row.findByRole('alert')).toHaveTextContent(
      'Run now could not be sent. The server could not finish the request.',
    );
  });

  it('[web-574] All feeds on Automation opens the Feeds view', async () => {
    const { user } = render('/settings/machines/mac-mini');

    await user.click(await screen.findByRole('link', { name: 'All feeds on Automation' }));

    await waitFor(() => expect(location()).toBe('/automation?view=feeds'));
  });

  it('[web-232] pinned schedules that could not be loaded offer Try again, which loads them', async () => {
    world.failing.add('schedules-list');
    const { user } = render('/settings/machines/mac-mini');
    const section = within(await screen.findByRole('region', { name: 'Schedules pinned here' }));

    expect(await section.findByText('The schedules could not be loaded.')).toBeInTheDocument();
    world.failing.delete('schedules-list');
    await user.click(section.getByRole('button', { name: 'Try again' }));

    await waitFor(() =>
      expect(section.queryByText('The schedules could not be loaded.')).not.toBeInTheDocument(),
    );
  });

  it('[web-546] says the pinned schedules are loading until they answer', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = world.fetch.getMockImplementation();
    world.fetch.mockImplementation(async (input, init) => {
      if (new URL(String(input), 'http://localhost').pathname === listClientSchedulesRoute.path) {
        await held;
      }
      return answer?.(input, init) ?? new Response(null, { status: 500 });
    });
    render('/settings/machines/mac-mini');

    const schedules = await screen.findByRole('region', { name: 'Schedules pinned here' });
    expect(within(schedules).getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText(/^No schedule is pinned/)).not.toBeInTheDocument();

    release();
    await waitFor(() => expect(within(schedules).queryByText('Loading…')).not.toBeInTheDocument());
  });

  it('[web-347] pinned schedules that cannot be loaded say so with an icon', async () => {
    world.failing.add('schedules-list');
    render('/settings/machines/mac-mini');

    const alert = await screen.findByText('The schedules could not be loaded.');
    expect(alert.closest('[role="alert"]')?.querySelector('svg')).not.toBeNull();
  });

  it('[web-118] feeds sealed with another key say so', async () => {
    world.feedMachines[0] = { name: 'mac-mini', text: 'not a document', requests: [] };
    render('/settings/machines/mac-mini');

    expect(
      await screen.findByText(
        'The feeds of mac-mini cannot be read here. They were sealed with another key.',
      ),
    ).toBeInTheDocument();
  });

  it('[web-118] a pinned schedule opens its editor in place and links to the filtered Automation', async () => {
    const { user } = render('/settings/machines/mac-mini');

    const list = within(await screen.findByRole('list', { name: 'Schedules pinned here' }));
    expect(await list.findByText('Home › /work/rumo')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open in Automation, filtered by this machine' }),
    ).toHaveAttribute('href', '/automation?machine=mac-mini');

    await user.click(list.getByRole('button', { name: /Nightly audit/ }));
    expect(await screen.findByRole('dialog', { name: 'Edit schedule' })).toBeInTheDocument();
    expect(location()).toBe('/settings/machines/mac-mini');
  });
});

describe('the machine page actions', () => {
  it('[web-118] revoking confirms, then leaves for the list', async () => {
    const { user } = render('/settings/machines/laptop');
    await user.click(await screen.findByRole('button', { name: 'Revoke machine' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Revoke laptop?' }));
    expect(world.revoked).toEqual([]);
    await user.click(dialog.getByRole('button', { name: 'Revoke machine' }));

    await waitFor(() => expect(location()).toBe('/settings/machines'));
    expect(world.revoked).toEqual(['laptop']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('[web-118] a revoke that fails says why, keeps the dialog open and offers Try again', async () => {
    world.failing.add('revoke');
    const { user } = render('/settings/machines/laptop');
    await user.click(await screen.findByRole('button', { name: 'Revoke machine' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Revoke machine' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'laptop could not be revoked. The server could not finish the request.',
    );
    expect(dialog.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(location()).toBe('/settings/machines/laptop');
  });

  it('[web-105] [web-347] a grant the server refuses says it is still off with an icon and raises a brief toast', async () => {
    world.failing.add('grant');
    const { user } = render('/settings/machines/mac-mini');
    await user.click(await screen.findByRole('switch', { name: 'mac-mini may act as me' }));

    const line = await inPlace('The grant could not be changed. It is still off.');
    expect(line).toBeInTheDocument();
    expect(line.closest('[role="alert"]')?.querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('switch', { name: 'mac-mini may act as me' })).not.toBeChecked();
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(toastOf()).toHaveTextContent('The grant could not be changed. It is still off.');
  });
});

describe('inside a wrapper', () => {
  const renderInWrapper = (path: string) => {
    vi.stubGlobal('fetch', world.fetch);
    return renderApp({
      path,
      check: world.check,
      clock: frozenClock,
      context: { pageOrigin: 'http://localhost', bridge: nativeBridge(world) },
    });
  };

  it('[web-390] Machines says where to add one and offers no Add machine', async () => {
    renderInWrapper('/settings/machines');
    const line = await screen.findByText(MACHINE_NOT_IN_APP);
    expect(line.closest('[role]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add machine' })).not.toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /^mac-mini/ })).toBeInTheDocument();
  });

  it('[web-390] a machine page says where to reissue a token, after the offline notice, with no Reissue token', async () => {
    renderInWrapper('/settings/machines/laptop');
    const line = await screen.findByText(REISSUE_NOT_IN_APP);
    expect(screen.queryByRole('button', { name: 'Reissue token' })).not.toBeInTheDocument();
    expect(line.closest('[role]')).toBeNull();
    const notice = screen.getByText(/has not checked in within/);
    expect(notice.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Revoke machine' })).toBeInTheDocument();
  });
});

describe('the machines list rows', () => {
  it('[web-069] shows presence, the CLI word when it needs action and the counts that are not zero', async () => {
    render('/settings/machines');

    const miniText = within(await rowOf('mac-mini'));
    expect(miniText.getByText('Online')).toBeInTheDocument();
    expect(miniText.getByText('Last seen 1 min ago')).toBeInTheDocument();
    expect(
      await miniText.findByText('2 directories · 1 feed · 1 pinned schedule'),
    ).toBeInTheDocument();
    expect(miniText.queryByText(/^CLI current/)).not.toBeInTheDocument();

    const laptop = within(await rowOf('laptop'));
    expect(laptop.getByText('Offline')).toBeInTheDocument();
    expect(laptop.getByText('Last seen 3 h ago')).toBeInTheDocument();
    expect(laptop.getByText('CLI outdated · 0.3.9')).toBeInTheDocument();
    expect(await laptop.findByText('1 directory')).toBeInTheDocument();

    const ciBox = within(await rowOf('ci-box'));
    expect(ciBox.getByText('Never seen')).toBeInTheDocument();
    expect(ciBox.getByText('No CLI reported')).toBeInTheDocument();
    expect(await ciBox.findByText('No directories')).toBeInTheDocument();
  });
});

describe('the machine page for a machine never seen', () => {
  it('[web-118] raises no offline alert and no CLI line and says what is missing beside the badges', async () => {
    render('/settings/machines/ci-box');

    expect(await screen.findByText('No CLI reported yet')).toBeInTheDocument();
    expect(screen.queryByText(/has not checked in within/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^CLI .* is outdated/)).not.toBeInTheDocument();
    expect(
      await screen.findByText(
        'No feeds. A feed runs in one of the machine’s directories, so it needs one first.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/^\d+$/, { selector: '.rumo-settings-count-text' }),
    ).not.toBeInTheDocument();
  });

  it('[web-118] an unknown name is titled Machines and carries no scope line', async () => {
    render('/settings/machines/nowhere');

    expect(await screen.findByRole('heading', { level: 1, name: 'Machines' })).toBeInTheDocument();
    expect(screen.queryByText(/^Only this machine/)).not.toBeInTheDocument();
  });

  it('[web-118] a folder with no repository shows a dash', async () => {
    render('/settings/machines/mac-mini');

    const row = within((await screen.findByText('/work/dotfiles')).closest('tr') as HTMLElement);
    expect(row.getByLabelText('No repository')).toBeInTheDocument();
  });
});

describe('the machine page feeds', () => {
  it('[web-118] a pending request names the action and when the machine applies it', async () => {
    const { user } = render('/settings/machines/mac-mini');
    const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);

    await user.click(row.getByRole('button', { name: /^Pause / }));
    await waitFor(() => expect(world.feedRequests).toHaveLength(1));

    expect(
      await row.findByText('Pause sent. mac-mini applies it on its next check.'),
    ).toBeInTheDocument();
  });
});

describe('the machine page on the middle tier', () => {
  it('[web-133] a feed row shows its two buttons and the integration line, not a menu', async () => {
    media.width = 768;
    world.feedMachines[0] = {
      name: 'mac-mini',
      text: JSON.stringify({
        feeds: [
          {
            id: '6769746875622d69',
            name: 'github-issues',
            status: 'idle',
            paused: false,
            integration: 'tools:github',
            action: 'open-issues',
          },
        ],
      }),
      requests: [],
    };
    render('/settings/machines/mac-mini');

    const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);
    expect(row.getByRole('button', { name: /^Pause / })).toBeInTheDocument();
    expect(row.getByRole('button', { name: /^Run now / })).toBeInTheDocument();
    expect(row.getByText('tools:github › open-issues')).toBeInTheDocument();
    expect(row.queryByRole('button', { name: 'Actions of github-issues' })).not.toBeInTheDocument();
  });

  it('[web-134] Status shows the last seen, the CLI with its version and when it was added, and the header leaves the CLI badge out', async () => {
    media.width = 768;
    render('/settings/machines/mac-mini');

    const status = within(await screen.findByRole('region', { name: 'Status' }));
    expect(await status.findByText('Last seen 1 min ago')).toBeInTheDocument();
    expect(status.getByText('Online')).toBeInTheDocument();
    expect(status.getByText('CLI current')).toBeInTheDocument();
    expect(status.getByText('Version 0.4.2')).toBeInTheDocument();
    expect(status.getByText('Added')).toBeInTheDocument();
    expect(screen.getAllByText('CLI current')).toHaveLength(1);
  });
});

describe('the machine page on a phone', () => {
  it('[web-118] shows the same facts in Status as a wide screen, says the CLI once, and keeps the feed actions as buttons', async () => {
    media.phone = true;
    const { user } = render('/settings/machines/mac-mini');

    const status = within(await screen.findByRole('region', { name: 'Status' }));
    expect(await status.findByText('Last seen 1 min ago')).toBeInTheDocument();
    expect(status.getByText('CLI current')).toBeInTheDocument();
    expect(status.getByText('Version 0.4.2')).toBeInTheDocument();
    expect(status.getByText('Added')).toBeInTheDocument();
    expect(screen.getAllByText('CLI current')).toHaveLength(1);
    expect(screen.getByText('Read-only here:', { exact: false })).toBeInTheDocument();

    const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);
    await user.click(row.getByRole('button', { name: 'Pause github-issues' }));
    await waitFor(() => expect(world.feedRequests).toHaveLength(1));
  });

  it('[web-069] Add machine and its token open as full-screen sheets with the field help', async () => {
    media.phone = true;
    await world.seedKeySetup();
    const { user } = render('/settings/machines');
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));

    const sheet = within(await screen.findByRole('dialog'));
    expect(sheet.getByText(NAME_HELP)).toBeInTheDocument();
    expect(sheet.getByText(PASSPHRASE_HELP)).toBeInTheDocument();
    await user.type(sheet.getByLabelText('Name'), 'build-1');
    await user.type(sheet.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(sheet.getByRole('button', { name: 'Add machine' }));

    expect(await sheet.findByText('build-1 is added')).toBeInTheDocument();
    expect(sheet.getByText('Copy both now.')).toBeInTheDocument();
    expect(sheet.getByText('rumo init --url http://localhost')).toBeInTheDocument();
    expect(sheet.getByText('On another computer')).toBeInTheDocument();
    for (const name of ['Copy token', 'Copy data key', 'Copy command', 'Copy both']) {
      expect(sheet.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(sheet.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('[web-760] a token box says Copied. after a copy and shows when the browser refuses it', async () => {
    media.phone = true;
    await world.seedKeySetup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    const { user } = render('/settings/machines');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(await screen.findByRole('button', { name: 'Add machine' }));
    const sheet = within(await screen.findByRole('dialog'));
    await user.type(sheet.getByLabelText('Name'), 'build-1');
    await user.type(sheet.getByLabelText('Passphrase'), PASSPHRASE);
    await user.click(sheet.getByRole('button', { name: 'Add machine' }));
    await sheet.findByText('build-1 is added');
    expect(sheet.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(sheet.getByRole('button', { name: 'Copy token' }));
    await waitFor(() =>
      expect(sheet.getAllByRole('status').some((it) => it.textContent === 'Copied.')).toBe(true),
    );

    writeText.mockRejectedValue(new Error('denied'));
    await user.click(sheet.getByRole('button', { name: 'Copy token' }));
    expect(await sheet.findByRole('alert')).toHaveTextContent('The browser did not allow copying.');
  });
});

describe('the machine page with folders and no feeds', () => {
  it('[web-118] says no feeds and how to add one on the machine', async () => {
    render('/settings/machines/laptop');

    expect(await screen.findByText('No feeds on this machine.')).toBeInTheDocument();
    expect(screen.getByText('rumo feeds add laptop <file>')).toBeInTheDocument();
  });
});

describe('the phone page of a machine that does not exist', () => {
  it('[web-118] reads Machines on a phone, not the unknown name', async () => {
    media.phone = true;
    render('/settings/machines/nowhere');

    expect(await screen.findByText('No machine named nowhere.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'nowhere' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Machines').length).toBeGreaterThan(0);
  });
});

describe('the machine page tasks', () => {
  const here = (): HTMLElement | null => screen.queryByRole('region', { name: 'Tasks here' });

  it('[web-549] lists the running, todo and waiting tasks of that machine, running first', async () => {
    const seeds = [
      { id: 't1', title: 'Queued', status: 'todo', machine: 'mac-mini' },
      { id: 'w1', title: 'Parked', status: 'waiting', machine: 'mac-mini' },
      { id: 'r1', title: 'Busy', status: 'running', machine: 'mac-mini' },
      { id: 'b1', title: 'Someday', status: 'backlog', machine: 'mac-mini' },
      { id: 'o1', title: 'Elsewhere', status: 'running', machine: 'laptop' },
    ] as const;
    for (const { machine, ...seed } of seeds) {
      await world.seed({ ...seed, overrides: { machine } });
    }
    render('/settings/machines/mac-mini');

    const list = await screen.findByRole('list', { name: 'Tasks here' });
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Busy', 'Queued', 'Parked']);
    expect(within(list).getByRole('link', { name: 'Busy' })).toHaveAttribute('href', '/tasks/r1');
  });

  it('[web-578] says a usage hold on a task pinned to the machine, and on no other', async () => {
    for (const [id, title, directoryId] of [
      ['pinned', 'Pinned here', DIRECTORY_REPO],
      ['loose', 'Not pinned', null],
    ] as const) {
      await world.seed({
        id,
        title,
        status: 'todo',
        overrides: { machine: 'mac-mini', directoryId },
      });
    }
    world.usageTexts.set(
      'mac-mini',
      JSON.stringify({
        held: 2,
        reached: ['fiveHour'],
        heldTasks: ['pinned', 'loose'],
        openTasks: [],
        windows: { fiveHour: { percent: 97, resetsAt: isoAt(minutes(180)) } },
      }),
    );
    render('/settings/machines/mac-mini');

    const list = await screen.findByRole('list', { name: 'Tasks here' });
    const rowAt = (title: string) =>
      within(within(list).getByRole('link', { name: title }).closest('li') as HTMLElement);
    await waitFor(() =>
      expect(rowAt('Pinned here').getByText('Usage hold, ends in 3 h')).toBeInTheDocument(),
    );
    expect(rowAt('Not pinned').queryByText(/Usage hold/)).not.toBeInTheDocument();
  });

  it('[web-549] shows no card when the machine has no such task', async () => {
    await world.seed({ id: 'o1', title: 'Elsewhere', status: 'running' });
    render('/settings/machines/mac-mini');

    expect(await screen.findByRole('region', { name: 'Status' })).toBeInTheDocument();
    await waitFor(() => expect(world.taskLists.length).toBeGreaterThan(0));
    expect(here()).not.toBeInTheDocument();
  });

  it('[web-549] says when the tasks could not be loaded, and Try again loads them', async () => {
    await world.seed({
      id: 'r1',
      title: 'Busy',
      status: 'running',
      overrides: { machine: 'mac-mini' },
    });
    world.failing.add('task-list');
    const { user } = render('/settings/machines/mac-mini');

    expect(await screen.findByText('The tasks could not be loaded.')).toBeInTheDocument();
    world.failing.delete('task-list');
    await user.click(within(here()!).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('link', { name: 'Busy' })).toBeInTheDocument();
  });
});

describe('the machine page skills and lanes', () => {
  const card = (name: 'Skills' | 'Lanes'): Promise<HTMLElement> =>
    screen.findByRole('region', { name });
  const catalog = JSON.stringify({
    skills: [
      { name: 'review', description: 'Review the diff' },
      { name: 'commit', description: null },
    ],
    dirs: {
      '/work/rumo': [{ name: 'e2e', description: null }],
      '/work/dotfiles': [{ name: 'lint', description: null }],
      '/work/empty': [],
    },
    lanes: [
      { name: 'heavy', default: true },
      { name: 'general', default: false },
    ],
  });
  const items = (list: HTMLElement): readonly (string | null)[] =>
    within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent);

  it('[web-575] lists the general skills, then each directory with skills, and the lanes with the default', async () => {
    world.catalogs = [{ name: 'mac-mini', catalog }];
    render('/settings/machines/mac-mini');

    const skills = within(await card('Skills'));
    await skills.findByRole('list', { name: 'General' });
    expect(skills.getAllByRole('heading', { level: 3 }).map((head) => head.textContent)).toEqual([
      'General',
      'In /work/dotfiles',
      'In /work/rumo',
    ]);
    expect(items(skills.getByRole('list', { name: 'General' }))).toEqual(['/commit', '/review']);
    expect(items(skills.getByRole('list', { name: 'In /work/rumo' }))).toEqual(['/e2e']);
    expect(items(within(await card('Lanes')).getByRole('list', { name: 'Lanes' }))).toEqual([
      'heavy (default)',
      'general',
    ]);
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .map((head) => head.textContent)
        .slice(-4),
    ).toEqual(['Schedules pinned here', 'Skills', 'Lanes', 'Revoke machine']);
  });

  it.each([
    ['the machine published none', 'mac-mini', []],
    ['its catalogue is empty on the server', 'mac-mini', [{ name: 'mac-mini', catalog: null }]],
    [
      'the catalogue lists nothing',
      'mac-mini',
      [{ name: 'mac-mini', catalog: JSON.stringify({ skills: [], dirs: {}, lanes: [] }) }],
    ],
    ['the machine was never seen', 'ci-box', [{ name: 'mac-mini', catalog }]],
  ])('[web-575] says nothing is published when %s', async (_case, machine, catalogs) => {
    world.catalogs = catalogs;
    render(`/settings/machines/${machine}`);

    expect(await screen.findByText('No skills published.')).toBeInTheDocument();
    expect(screen.getByText('No lanes published.')).toBeInTheDocument();
  });

  it.each([
    ['does not open', { name: 'mac-mini', catalog, sealedFor: 'laptop' }],
    ['is not JSON', { name: 'mac-mini', catalog: 'not a document' }],
  ])(
    '[web-575] says the catalogue cannot be read when it %s, never that nothing is published',
    async (_case, entry) => {
      world.catalogs = [entry];
      render('/settings/machines/mac-mini');

      const sentence = "This machine's catalog cannot be read here.";
      expect(await within(await card('Skills')).findByText(sentence)).toBeInTheDocument();
      expect(within(await card('Lanes')).getByText(sentence)).toBeInTheDocument();
      expect(screen.queryByText(/published\./)).not.toBeInTheDocument();
    },
  );

  it('[web-575] says it is loading until the catalogue answers', async () => {
    world.catalogs = [{ name: 'mac-mini', catalog }];
    let release = (): void => undefined;
    world.holdCatalogs = new Promise((resolve) => {
      release = resolve;
    });
    render('/settings/machines/mac-mini');

    expect(within(await card('Skills')).getByText('Loading…')).toBeInTheDocument();
    expect(within(await card('Lanes')).getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText(/published\./)).not.toBeInTheDocument();

    release();
    expect(await screen.findByRole('list', { name: 'Lanes' })).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('[web-575] says when the request failed, shows neither card, and Try again loads them', async () => {
    world.catalogs = [{ name: 'mac-mini', catalog }];
    world.failing.add('catalogs');
    const { user } = render('/settings/machines/mac-mini');

    const sentence = await screen.findByText('The skills and lanes could not be loaded.');
    expect(screen.queryByRole('region', { name: 'Skills' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Lanes' })).not.toBeInTheDocument();

    world.failing.delete('catalogs');
    await user.click(
      within(sentence.closest('[data-tone]') as HTMLElement).getByRole('button', {
        name: 'Try again',
      }),
    );

    expect(await screen.findByRole('list', { name: 'Lanes' })).toBeInTheDocument();
    expect(screen.queryByText('The skills and lanes could not be loaded.')).not.toBeInTheDocument();
  });

  it('[web-575] says a revoked machine publishes no skills and no lanes', async () => {
    world.catalogs = [];
    world.machines = world.machines.map((machine) =>
      machine.name === 'mac-mini' ? { ...machine, revokedAt: isoAt(-minutes(5)) } : machine,
    );
    render('/settings/machines/mac-mini');

    expect(await screen.findByText(/^Revoked /)).toBeInTheDocument();
    expect(await screen.findByText('No skills published.')).toBeInTheDocument();
    expect(screen.getByText('No lanes published.')).toBeInTheDocument();
  });
});

describe('what a machine shows about its load', () => {
  const published = (fiveHour: string, sevenDay: string = isoAt(minutes(4320))): string =>
    JSON.stringify({
      held: 0,
      windows: {
        fiveHour: { percent: 62, resetsAt: fiveHour },
        sevenDay: { percent: 41, resetsAt: sevenDay },
      },
    });
  const past = isoAt(-minutes(5));
  const bars = async (): Promise<(string | null)[]> =>
    within(await screen.findByRole('list', { name: 'Usage' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);

  it('[web-578] shows a bar per usage window with the time of its reset', async () => {
    world.usageTexts.set('mac-mini', published(isoAt(minutes(180))));
    render('/settings/machines/mac-mini');

    const [first, second] = await bars();
    expect(first).toBe('5-hour 62% · resets in 3 h');
    expect(second).toMatch(/^Weekly 41% · resets /);
  });

  it('[web-578] leaves out a window past its reset, on the page and on the list', async () => {
    world.usageTexts.set('mac-mini', published(isoAt(minutes(180)), past));
    const { router } = render('/settings/machines/mac-mini');

    expect(await bars()).toEqual(['5-hour 62% · resets in 3 h']);

    await router.navigate('/settings/machines');
    await screen.findByRole('table', { name: 'Machines' });
    const mini = within(await rowOf('mac-mini'));
    expect(await mini.findByText('5-hour 62%')).toBeInTheDocument();
    expect(mini.queryByText(/Weekly/)).not.toBeInTheDocument();
  });

  it('[web-578] shows no Usage when no window is current', async () => {
    await world.seed({
      id: 'pinned',
      title: 'Pinned here',
      status: 'todo',
      overrides: { machine: 'mac-mini', directoryId: DIRECTORY_REPO },
    });
    // A hold on a window that has no bar puts a line on the page once the usage is open.
    world.usageTexts.set(
      'mac-mini',
      JSON.stringify({
        held: 1,
        reached: ['monthly'],
        heldTasks: ['pinned'],
        openTasks: [],
        windows: {
          fiveHour: { percent: 62, resetsAt: past },
          sevenDay: { percent: 41, resetsAt: past },
          monthly: { percent: 97, resetsAt: isoAt(minutes(180)) },
        },
      }),
    );
    world.usageTexts.set('laptop', published(isoAt(minutes(180))));
    const { router } = render('/settings/machines');

    const laptop = within(await rowOf('laptop'));
    await laptop.findByText(/5-hour 62%/);
    const mini = within(await rowOf('mac-mini'));
    expect(mini.queryByText(/5-hour|Weekly/)).not.toBeInTheDocument();

    await router.navigate('/settings/machines/mac-mini');
    await screen.findByRole('region', { name: 'Tasks here' });
    await screen.findByText('Usage hold, ends in 3 h');
    expect(screen.queryByText('Usage')).not.toBeInTheDocument();
    expect(screen.queryByText(/62%|41%/)).not.toBeInTheDocument();
  });

  it('[web-578] drops a window when its reset passes with the page open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let now = FROZEN_NOW;
    world.usageTexts.set('mac-mini', published(isoAt(minutes(1))));
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/settings/machines/mac-mini', check: world.check, clock: () => now });
    expect(await bars()).toHaveLength(2);

    now += minutes(2);
    await act(() => vi.advanceTimersByTimeAsync(30_000));

    expect(await bars()).toEqual([expect.stringMatching(/^Weekly 41%/)]);
    vi.useRealTimers();
  });

  it('[web-578] a phone shows the same usage', async () => {
    media.phone = true;
    world.usageTexts.set('mac-mini', published(isoAt(minutes(180)), past));
    render('/settings/machines/mac-mini');

    expect(await bars()).toEqual(['5-hour 62% · resets in 3 h']);
  });

  it('[web-578] keeps the line when the published usage has no share', async () => {
    world.usageTexts.set('mac-mini', JSON.stringify({ tokens: 1200 }));
    render('/settings/machines/mac-mini');

    expect(await screen.findByText('tokens 1,200')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Usage' })).not.toBeInTheDocument();
  });

  it('[web-578] the list adds running tasks, usage and the grant, only where there is something', async () => {
    world.usageTexts.set('mac-mini', published(isoAt(minutes(180))));
    world.grants.add('mac-mini');
    await world.seedTask({
      id: '99999999-9999-4999-8999-999999999991',
      title: 'Running here',
      status: 'running',
      overrides: { machine: 'mac-mini' },
    });
    render('/settings/machines');

    const mini = within(await rowOf('mac-mini'));
    expect(await mini.findByText(/· 1 running$/)).toBeInTheDocument();
    expect(await mini.findByText('5-hour 62% · Weekly 41%')).toBeInTheDocument();
    expect(mini.getByText('On')).toBeInTheDocument();
    const laptop = within(await rowOf('laptop'));
    expect(laptop.queryByText(/running|5-hour/)).not.toBeInTheDocument();
    expect(laptop.getByText('Off')).toBeInTheDocument();
  });

  it('[web-578] a task here says its time or what it waits for, and a High or Urgent priority', async () => {
    await world.seedTask({
      id: '99999999-9999-4999-8999-999999999991',
      title: 'Running here',
      status: 'running',
      overrides: { machine: 'mac-mini', priority: 'high' },
    });
    await world.seedTask({
      id: '99999999-9999-4999-8999-999999999992',
      title: 'Parked here',
      status: 'todo',
      overrides: { machine: 'mac-mini', paused: true },
    });
    render('/settings/machines/mac-mini');

    const here = await screen.findByRole('list', { name: 'Tasks here' });
    const [running, parked] = within(here).getAllByRole('listitem');
    expect(running).toHaveTextContent('No activity yet');
    expect(running).toHaveTextContent('High');
    expect(parked).toHaveTextContent('Paused');
    expect(parked).not.toHaveTextContent(/High|Urgent|Normal/);
  });
});

describe('usage kept from a previous answer', () => {
  const published = JSON.stringify({
    windows: { fiveHour: { percent: 62, resetsAt: isoAt(minutes(180)) } },
  });
  const share = (): HTMLElement | null => screen.queryByText(/62%/);

  it('[web-578] goes when the token is reissued and the machine publishes none', async () => {
    await world.seedKeySetup();
    world.usageTexts.set('mac-mini', published);
    const { user } = render('/settings/machines/mac-mini');
    await screen.findByText(/62%/);

    await user.click(screen.getByRole('button', { name: 'Reissue token' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Passphrase'), PASSPHRASE);
    world.usageTexts.clear();
    await user.click(dialog.getByRole('button', { name: 'Reissue token' }));

    await waitFor(() => expect(share()).not.toBeInTheDocument());
  });

  it('[web-118] Reissue token says what it clears, that the grant goes off, and which tasks run on the machine', async () => {
    world.grants.add('mac-mini');
    for (const [id, title, status] of [
      ['r1', 'Rebuild the index', 'running'],
      ['r2', 'Benchmark the export', 'running'],
      ['r3', 'Not started yet', 'todo'],
    ] as const) {
      await world.seed({ id, title, status, overrides: { machine: 'mac-mini' } });
    }
    const { user } = render('/settings/machines/mac-mini');
    await user.click(await screen.findByRole('button', { name: 'Reissue token' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Reissue token for mac-mini?' }),
    );

    expect(dialog.getByText('May act as me turns off.')).toBeInTheDocument();
    expect(
      dialog.getByText(
        'What mac-mini published (skills, lanes, usage and feeds) is cleared until it publishes again.',
      ),
    ).toBeInTheDocument();
    const running = within(await dialog.findByRole('status'));
    expect(running.getByText('mac-mini runs 2 tasks now.')).toBeInTheDocument();
    expect(running.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Rebuild the index',
      'Benchmark the export',
    ]);
  });

  it('[web-118] Reissue token leaves the grant out while it is off and lists no task when none runs', async () => {
    const { user } = render('/settings/machines/mac-mini');
    await user.click(await screen.findByRole('button', { name: 'Reissue token' }));
    const dialog = within(await screen.findByRole('dialog'));

    expect(dialog.getByText(/is cleared until it publishes again/)).toBeInTheDocument();
    expect(dialog.queryByText('May act as me turns off.')).not.toBeInTheDocument();
    expect(dialog.queryByRole('status')).not.toBeInTheDocument();
  });

  it('[web-578] does not cross to another server with a machine of the same name', async () => {
    const { user } = await openTwoServers(
      '/settings/machines',
      { id: 'b1', title: 'On B', status: 'todo' },
      async (a, b) => {
        for (const each of [a, b]) {
          each.features = ['machine-presence'];
          each.machines = [{ name: 'mac-mini', clientStatus: 'current' }];
        }
        b.machines = [...b.machines, { name: 'only-on-b', clientStatus: 'current' }];
        a.usageTexts.set('mac-mini', published);
      },
    );
    await screen.findByText(/62%/);

    await pickRow(user, await column(await openScope(user), 'Server'), 'Server B');

    await screen.findByRole('link', { name: /^only-on-b/ });
    expect(share()).not.toBeInTheDocument();
  });
});
