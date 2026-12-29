import {
  advertisedCliClientMachinesRoute,
  listClientDirectoriesRoute,
  listClientMachinesRoute,
} from '@rumo/contract';
import { bindings, seal } from '@rumo/sealing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, useState, type ReactNode } from 'react';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RunsOn, type RunsOnValue } from '../src/components/runs-on/index.js';
import { OWNER_KEYS, frozenClock, hours, isoAt, minutes } from './board-world.js';
import { json } from './fake-board.js';
import { renderApp } from './render.js';
import { DIRECTORY_DOCS, DIRECTORY_REPO, PROJECT_WORK, TaskWorld } from './task-world.js';

const LAPTOP_CODE = '77777777-7777-4777-8777-777777777777';

interface Directory {
  readonly id: string;
  readonly path: string;
}

class RunsOnWorld extends TaskWorld {
  readonly byMachine = new Map<string, readonly Directory[]>();
  readonly failing = new Set<string>();
  readonly used = new Set<string>();
  failMachines = false;
  versionToInstall: string | null = '0.10.2';
  versionAsked = 0;

  protected override async answer(
    method: string,
    path: string,
    body: Record<string, unknown> | null,
  ): Promise<Response> {
    if (method === 'GET' && path === listClientMachinesRoute.path && this.failMachines) {
      return json(500, { error: { code: 'unavailable', message: 'down' } });
    }
    if (method === 'GET' && path === advertisedCliClientMachinesRoute.path) {
      this.versionAsked += 1;
      return json(200, { version: this.versionToInstall });
    }
    if (method === 'GET' && path === listClientDirectoriesRoute.path) {
      const query = new URL(this.current.pathWithQuery, 'http://localhost').searchParams;
      this.directoryQueries.push(query);
      const withLastUsed = query.get('withLastUsed') === 'true';
      const machine = query.get('machine') ?? '';
      if (this.failing.has(machine)) {
        return json(500, { error: { code: 'unavailable', message: 'down' } });
      }
      const keys = await OWNER_KEYS;
      return json(200, {
        directories: await Promise.all(
          (this.byMachine.get(machine) ?? []).map(async (directory) => ({
            id: directory.id,
            path: await seal(keys, bindings.directoryPath(directory.id), directory.path),
            repo: null,
            projectId: PROJECT_WORK,
            ...(withLastUsed
              ? { lastUsedAt: this.used.has(directory.id) ? isoAt(-hours(1)) : null }
              : {}),
          })),
        ),
      });
    }
    return super.answer(method, path, body);
  }
}

let world: RunsOnWorld;
let changes: RunsOnValue[];

const MAC_MINI_RUMO: RunsOnValue = { machine: 'mac-mini', directoryId: DIRECTORY_REPO };

const mount = (
  initial: RunsOnValue = null,
  projectLabel = 'Work',
  keepUnlisted?: { readonly path: string | null },
) => {
  const Host = (): ReactNode => {
    const [value, setValue] = useState<RunsOnValue>(initial);
    return createElement(
      'div',
      null,
      createElement(RunsOn, {
        value,
        projectId: PROJECT_WORK,
        projectLabel,
        ...(keepUnlisted === undefined ? {} : { keepUnlisted }),
        onChange: (next: RunsOnValue) => {
          changes.push(next);
          setValue(next);
        },
      }),
      createElement('output', { 'data-testid': 'value' }, JSON.stringify(value)),
    );
  };
  const router = createMemoryRouter([{ path: '*', element: createElement(Host) }]);
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ check: world.check, clock: frozenClock, router });
};

const pill = () => screen.findByRole('combobox', { name: /^Runs on/ });
const held = (): string => screen.getByTestId('value').textContent ?? '';

const openList = async (user: ReturnType<typeof mount>['user']): Promise<HTMLElement> => {
  const trigger = await pill();
  await waitFor(() => expect(trigger).toBeEnabled());
  await user.click(trigger);
  return screen.findByRole('listbox', { name: 'Runs on' });
};

const describedBy = (element: HTMLElement): string =>
  document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent ?? '';

beforeEach(() => {
  world = new RunsOnWorld({ session: 'not-required' });
  changes = [];
  world.features = ['projects', 'directories', 'machine-presence'];
  world.onlineWithinSeconds = 270;
  world.projects = [{ id: PROJECT_WORK, name: 'Work' }];
  world.machines = [
    { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
    { name: 'mac-mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(2)) },
  ];
  world.byMachine.set('mac-mini', [
    { id: DIRECTORY_DOCS, path: '~/workspace/rumo-docs' },
    { id: DIRECTORY_REPO, path: '~/workspace/rumo' },
  ]);
  world.byMachine.set('laptop', [{ id: LAPTOP_CODE, path: '~/code/rumo' }]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Runs on', () => {
  it('[web-111] lists Any machine first, then each directory with the machine it is on', async () => {
    const { user } = mount(MAC_MINI_RUMO);

    const list = await openList(user);

    const rows = within(list)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(rows).toEqual([
      'Any machine',
      'laptop · ~/code/rumo',
      'mac-mini · ~/workspace/rumo',
      'mac-mini · ~/workspace/rumo-docs',
    ]);
    expect(within(list).queryByText(/^Offline/)).toBeNull();
    expect(within(list).getByRole('option', { name: /Any machine/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(within(list).getByRole('option', { name: '~/workspace/rumo' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(world.directoryQueries.map((query) => query.get('machine')).sort()).toEqual([
      'laptop',
      'mac-mini',
    ]);
    expect(world.directoryQueries.every((query) => query.get('project') === PROJECT_WORK)).toBe(
      true,
    );
  });

  it('[web-624] lists a directory declared elsewhere within a minute, with no change event', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = mount();
    const list = await openList(user);
    expect(await within(list).findByRole('option', { name: '~/code/rumo' })).toBeInTheDocument();

    world.byMachine.set('laptop', [{ id: LAPTOP_CODE, path: '~/code/moved' }]);
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));

    expect(await within(list).findByRole('option', { name: '~/code/moved' })).toBeInTheDocument();
  });

  it('[web-111] puts the machine that is online before the one that is offline', async () => {
    world.machines = [
      { name: 'a-offline', clientStatus: 'current', lastSeenAt: isoAt(-hours(3)) },
      { name: 'z-online', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
    ];
    world.byMachine.set('a-offline', [{ id: LAPTOP_CODE, path: '/a' }]);
    world.byMachine.set('z-online', [{ id: DIRECTORY_REPO, path: '/z' }]);
    const { user } = mount();

    const list = await openList(user);

    const paths = within(list)
      .getAllByRole('option')
      .map((option) => option.getAttribute('aria-label'));
    expect(paths.slice(1)).toEqual(['/z', '/a']);
    expect(within(list).getByText('Offline · last seen 3 h ago')).toBeInTheDocument();
    expect(within(list).getByRole('option', { name: '/a' })).toHaveAccessibleDescription(
      'Offline · last seen 3 h ago',
    );
  });

  it('[web-111] says what Any machine does and what a pinned choice does', async () => {
    const { user } = mount();
    const trigger = await pill();
    await waitFor(() => expect(trigger).toBeEnabled());
    expect(trigger).toHaveAccessibleName('Runs on: Any machine');
    expect(describedBy(trigger)).toBe(
      'The first free machine with a folder in this project takes it.',
    );

    await user.click(trigger);
    await user.click(await screen.findByRole('option', { name: '~/workspace/rumo' }));

    expect(changes).toEqual([MAC_MINI_RUMO]);
    expect(held()).toBe(JSON.stringify(MAC_MINI_RUMO));
    const pinned = await pill();
    expect(pinned).toHaveAccessibleName('Runs on: mac-mini ~/workspace/rumo');
    expect(describedBy(pinned)).toBe('Only mac-mini runs it, in ~/workspace/rumo.');
  });

  it('[web-111] choosing Any machine clears the pinned machine and directory', async () => {
    const { user } = mount(MAC_MINI_RUMO);
    const list = await openList(user);

    await user.click(within(list).getByRole('option', { name: /Any machine/ }));

    expect(changes).toEqual([null]);
    expect(held()).toBe('null');
    expect(await pill()).toHaveAccessibleName('Runs on: Any machine');
  });

  it('[web-111] a pinned machine that is offline shows the warning line naming when it was last seen', async () => {
    world.machines = [
      { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-hours(3)) },
      { name: 'mac-mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(2)) },
    ];
    mount({ machine: 'laptop', directoryId: LAPTOP_CODE });

    const trigger = await screen.findByRole('combobox', { name: 'Runs on: laptop ~/code/rumo' });

    expect(describedBy(trigger)).toBe(
      'laptop is offline, last seen 3 h ago. The task waits until it is back. Choose Any machine to run it elsewhere.',
    );
  });

  it('[web-111] shows no online state and no offline warning when the server has no machine presence', async () => {
    world.features = ['projects', 'directories'];
    world.machines = [
      { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-hours(30)) },
      { name: 'mac-mini', clientStatus: 'current', lastSeenAt: isoAt(-hours(30)) },
    ];
    const { user } = mount({ machine: 'laptop', directoryId: LAPTOP_CODE });

    const trigger = await screen.findByRole('combobox', { name: 'Runs on: laptop ~/code/rumo' });
    expect(describedBy(trigger)).toBe('Only laptop runs it, in ~/code/rumo.');
    await user.click(trigger);
    const list = await screen.findByRole('listbox', { name: 'Runs on' });

    expect(within(list).queryByText(/online|offline/)).toBeNull();
    expect(world.machineQueries.every((query) => !query.includes('withPresence'))).toBe(true);
  });

  it('[web-111] asks for presence only when the server advertises it', async () => {
    mount();
    await pill();

    await waitFor(() =>
      expect(world.machineQueries.some((query) => query.includes('withPresence=true'))).toBe(true),
    );
  });

  it('[web-262] shows an inert Any machine and links to the set-up when there is no machine', async () => {
    world.machines = [];
    mount();

    const line = await screen.findByText(/No machine is connected yet\./);
    expect(within(line).getByRole('link', { name: 'Add a machine' })).toHaveAttribute(
      'href',
      '/setup',
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Any machine/ })).toBeNull();
    expect(screen.getByText('Any machine')).toBeInTheDocument();
  });

  it('[web-111] leaves out a machine without a directory in the project', async () => {
    world.byMachine.set('laptop', []);
    const { user } = mount();

    const list = await openList(user);

    expect(within(list).queryByRole('group', { name: 'laptop' })).toBeNull();
    expect(within(list).getByRole('group', { name: 'mac-mini' })).toBeInTheDocument();
  });

  it('[web-111] says the project cannot be pinned and links to its page when no machine has a directory', async () => {
    world.byMachine.clear();
    const { user } = mount();

    const list = await openList(user);

    expect(within(list).getAllByRole('option')).toHaveLength(1);
    const note = screen.getByText(/Work has no directory on any machine/);
    expect(note).toHaveTextContent('so it cannot be pinned to one.');
    expect(
      within(note).getByRole('link', { name: 'Add a directory in Settings › Projects' }),
    ).toHaveAttribute('href', `/settings/projects/${PROJECT_WORK}`);
  });

  it('shows the no-directory line with a link to the project page when no machine lists one', async () => {
    world.byMachine.clear();
    mount();

    const trigger = await pill();

    await waitFor(() =>
      expect(describedBy(trigger)).toBe(
        'Work has no directory yet. Add a directory to run its tasks.',
      ),
    );
    expect(screen.getByRole('link', { name: 'Add a directory' })).toHaveAttribute(
      'href',
      `/settings/projects/${PROJECT_WORK}`,
    );
  });

  describe('when a server picks the folder for Any machine', () => {
    beforeEach(() => {
      world.features = ['projects', 'directories', 'project-directories', 'machine-presence'];
      world.byMachine.set('laptop', [
        { id: LAPTOP_CODE, path: '~/code/rumo' },
        { id: DIRECTORY_DOCS, path: '~/code/docs' },
      ]);
    });

    it('asks for last use and warns that no machine can pick a folder when each has several unused', async () => {
      mount();

      const trigger = await pill();

      await waitFor(() =>
        expect(describedBy(trigger)).toBe(
          'No machine can pick a folder for Any machine yet. Pick a directory for this task.',
        ),
      );
      expect(world.directoryQueries.every((query) => query.get('withLastUsed') === 'true')).toBe(
        true,
      );
    });

    it('stops warning once a directory is picked', async () => {
      const { user } = mount();
      const list = await openList(user);
      await waitFor(() =>
        expect(within(list).getByRole('option', { name: '~/code/rumo' })).toBeInTheDocument(),
      );

      await user.click(within(list).getByRole('option', { name: '~/code/rumo' }));

      expect(describedBy(await pill())).toBe('Only laptop runs it, in ~/code/rumo.');
    });

    it('does not ask for last use or warn on a server without project directories', async () => {
      world.features = ['projects', 'directories', 'machine-presence'];
      mount();

      const trigger = await pill();

      await waitFor(() => expect(world.directoryQueries.length).toBeGreaterThan(0));
      expect(world.directoryQueries.every((query) => !query.has('withLastUsed'))).toBe(true);
      expect(describedBy(trigger)).toBe(
        'The first free machine with a folder in this project takes it.',
      );
    });
  });

  it('[web-111] one machine failing to list its directories keeps its group and the others working', async () => {
    world.failing.add('laptop');
    const { user } = mount();

    const list = await openList(user);

    await waitFor(() =>
      expect(within(list).getByText('Its directories could not be loaded.')).toBeInTheDocument(),
    );
    expect(within(list).getByRole('group', { name: 'laptop' })).toBeInTheDocument();
    await user.click(within(list).getByRole('option', { name: '~/workspace/rumo' }));
    expect(changes).toEqual([MAC_MINI_RUMO]);
  });

  it('[web-111] when machines cannot be listed the control stays on Any machine and says why', async () => {
    world.failMachines = true;
    mount();

    expect(
      await screen.findByText(
        'Machines could not be loaded, so the task can only run on any machine.',
      ),
    ).toBeInTheDocument();
    expect(await pill()).toBeDisabled();
  });

  it('[web-111] a stored place that is no longer listed falls back to Any machine once the lists loaded', async () => {
    mount({ machine: 'mac-mini', directoryId: LAPTOP_CODE });

    await waitFor(() => expect(changes).toEqual([null]));
    expect(held()).toBe('null');
  });

  it('[web-111] with keepUnlisted an unlisted place is never cleared and shows the machine with the given path', async () => {
    mount({ machine: 'mac-mini', directoryId: LAPTOP_CODE }, 'Work', { path: '~/elsewhere' });

    const trigger = await screen.findByRole('combobox', {
      name: 'Runs on: mac-mini ~/elsewhere',
    });
    await waitFor(() => expect(trigger).toBeEnabled());
    expect(changes).toEqual([]);
    expect(held()).toContain(LAPTOP_CODE);
    expect(describedBy(trigger)).toContain('Only mac-mini runs it, in ~/elsewhere.');
  });

  it('[web-111] with keepUnlisted and no known path the pill says the directory is outside the project', async () => {
    mount({ machine: 'mac-mini', directoryId: LAPTOP_CODE }, 'Work', { path: null });

    const trigger = await screen.findByRole('combobox', {
      name: 'Runs on: mac-mini a directory outside Work',
    });
    expect(changes).toEqual([]);
    expect(within(trigger).getByText('a directory outside Work')).toHaveAttribute('data-prose');
    expect(within(trigger).getByText('mac-mini')).not.toHaveAttribute('data-prose');
  });

  it('[web-111] a stored place that is listed stays', async () => {
    mount(MAC_MINI_RUMO);

    await screen.findByRole('combobox', { name: 'Runs on: mac-mini ~/workspace/rumo' });
    expect(changes).toEqual([]);
  });

  it('[web-111] is not drawn when the server has no directories', async () => {
    world.features = ['projects'];
    mount();

    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull());
    expect(world.directoryQueries).toHaveLength(0);
    expect(screen.queryByText(/first free machine/)).toBeNull();
  });

  it('[web-111] picks a directory from the keyboard', async () => {
    const { user } = mount();
    const trigger = await pill();
    await waitFor(() => expect(trigger).toBeEnabled());
    trigger.focus();

    await user.keyboard('{ArrowDown}');
    await screen.findByRole('listbox', { name: 'Runs on' });
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(changes).toEqual([MAC_MINI_RUMO]);
  });

  it('[web-111] jumps to the directory whose path starts with the typed letters', async () => {
    const { user } = mount();
    const trigger = await pill();
    await waitFor(() => expect(trigger).toBeEnabled());
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('listbox', { name: 'Runs on' });

    await user.keyboard('code{Enter}');

    expect(changes).toEqual([{ machine: 'laptop', directoryId: LAPTOP_CODE }]);
  });

  it('[web-457] an arrow pressed as soon as the list opens moves from the pinned directory', async () => {
    const { user } = mount(MAC_MINI_RUMO);
    const list = await openList(user);
    await waitFor(() =>
      expect(within(list).getByRole('option', { name: '~/code/rumo' })).toBeInTheDocument(),
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    const trigger = await pill();

    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Enter', code: 'Enter' });

    expect(changes).toEqual([{ machine: 'mac-mini', directoryId: DIRECTORY_DOCS }]);
  });

  it('[web-111] closes the list on Escape without changing the value', async () => {
    const { user } = mount();
    await openList(user);

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(changes).toEqual([]);
  });
});

describe('a refused machine in Runs on', () => {
  const REASON = 'This server no longer accepts CLI 0.7.4. Install 0.10.2 on mac-mini.';
  const refuse = (clientVersion: string | undefined = '0.7.4'): void => {
    world.machines = [
      { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
      {
        name: 'mac-mini',
        clientStatus: 'incompatible',
        lastSeenAt: isoAt(-minutes(2)),
        ...(clientVersion === undefined ? {} : { clientVersion }),
      },
    ];
  };

  it('[web-532] lists its folders disabled, each with the reason, and typing skips them', async () => {
    refuse();
    world.byMachine.set('laptop', [{ id: LAPTOP_CODE, path: '~/workspace/zulu' }]);
    const { user } = mount();
    const list = await openList(user);

    await waitFor(() => expect(within(list).getAllByText(REASON)).toHaveLength(2));
    const refused = within(list).getByRole('option', { name: '~/workspace/rumo' });
    expect(refused).toHaveAccessibleDescription(REASON);
    expect(refused).toHaveAttribute('data-combobox-disabled');
    await user.keyboard('workspace{Enter}');

    expect(changes).toEqual([{ machine: 'laptop', directoryId: LAPTOP_CODE }]);
  });

  it('[web-532] a value on it becomes Any machine', async () => {
    refuse();
    mount(MAC_MINI_RUMO);

    await waitFor(() => expect(changes).toEqual([null]));
    expect(await pill()).toHaveAccessibleName('Runs on: Any machine');
  });

  it.each([
    ['a listed folder', DIRECTORY_REPO, '~/workspace/rumo'],
    ['a folder outside the project', LAPTOP_CODE, '~/elsewhere'],
  ])('[web-532] with keepUnlisted %s stays shown with the reason', async (_, directoryId, path) => {
    refuse();
    mount({ machine: 'mac-mini', directoryId }, 'Work', { path });

    const trigger = await screen.findByRole('combobox', { name: `Runs on: mac-mini ${path}` });

    await waitFor(() => expect(describedBy(trigger)).toBe(REASON));
    expect(changes).toEqual([]);
  });

  it('[web-532] blocks Any machine with the reason when every machine with a folder is refused', async () => {
    refuse();
    world.byMachine.delete('laptop');
    mount();

    const trigger = await pill();

    await waitFor(() => expect(describedBy(trigger)).toBe(REASON));
    expect(document.getElementById(trigger.getAttribute('aria-describedby') ?? '')).toHaveAttribute(
      'data-tone',
      'danger',
    );
  });

  it('[web-532] asks for the version to install only when a machine is refused', async () => {
    const { user } = mount();
    const list = await openList(user);
    await within(list).findByRole('option', { name: '~/workspace/rumo' });

    expect(world.versionAsked).toBe(0);
  });
});
