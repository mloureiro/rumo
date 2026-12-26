import { screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { createMemoryRouter, type DataRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appRoutes } from '../src/app/index.js';
import { SCOPE_TAGS, SETTINGS_SECTIONS } from '../src/routes/settings/settings-sections.js';
import { frozenClock } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';

let world: PagesWorld;
let router: DataRouter;

const location = (): string => {
  const { pathname, search } = router.state.location;
  return `${pathname}${search}`;
};

const render = (path: string, history?: { entries: string[]; index: number }) => {
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({
    path,
    check: world.check,
    clock: frozenClock,
    ...(history === undefined
      ? {}
      : {
          router: createMemoryRouter(appRoutes, {
            initialEntries: history.entries,
            initialIndex: history.index,
          }),
        }),
  });
  router = view.router;
  return view;
};

const sideList = () => screen.findByRole('navigation', { name: 'Settings' });

const settled = (find: () => HTMLElement | null): Promise<void> =>
  waitFor(() => expect(find()).toBeInTheDocument());

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['machine-grant', 'feeds', 'shared-agents', 'link-rules', 'title-rules'];
  world.machines = [
    { name: 'laptop', clientStatus: 'current' },
    { name: 'old-box', clientStatus: 'outdated' },
  ];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Settings routes', () => {
  for (const section of SETTINGS_SECTIONS) {
    it(`[web-117] /settings/${section.path} renders its page and keeps it on a fresh load`, async () => {
      render(`/settings/${section.path}`);

      await settled(() => screen.queryByRole('heading', { level: 1, name: section.label }));
      await settled(() =>
        screen.queryByText(section.lead ?? SCOPE_TAGS[section.scope ?? 'account'].text),
      );
      await waitFor(async () =>
        expect(
          within(await sideList()).getByRole('link', { name: new RegExp(`^${section.label}\\b`) }),
        ).toHaveAttribute('aria-current', 'page'),
      );
      expect(document.title).toBe(`${section.label} · Rumo`);
    });
  }

  it('[web-117] lists the pages in five groups on a desktop, Projects between Account and Board rules', async () => {
    render('/settings/account');

    await waitFor(async () => {
      const side = await sideList();
      const groups = within(side)
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent);
      expect(groups).toEqual(['Account', 'Projects', 'Board rules', 'Machines', 'About']);
      expect(within(side).getAllByRole('link')).toHaveLength(SETTINGS_SECTIONS.length);
    });
  });

  it('[web-117] counts the machines that need attention next to Machines', async () => {
    render('/settings/account');

    await waitFor(async () =>
      expect(within(await sideList()).getByRole('link', { name: /^Machines/ })).toHaveTextContent(
        '1, 1 need attention',
      ),
    );
  });

  it('[web-117] /settings shows the index beside the side list on a desktop, with no page current', async () => {
    render('/settings');

    await waitFor(async () => {
      const index = screen.getByRole('navigation', { name: 'All pages' });
      expect(within(index).getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
      expect(within(index).getByText('http://localhost').closest('p')).toHaveTextContent(
        /^localhost · http:\/\/localhost$/,
      );
      expect(within(index).getAllByRole('link')).toHaveLength(SETTINGS_SECTIONS.length);
      expect(within(index).getByRole('link', { name: /^Machines/ })).toHaveTextContent(
        '1, 1 need attention',
      );
      const side = await sideList();
      expect(within(side).getAllByRole('link')).toHaveLength(SETTINGS_SECTIONS.length);
      expect(side.querySelector('[aria-current]')).toBeNull();
    });
    expect(location()).toBe('/settings');
    expect(document.title).toBe('Settings · Rumo');
  });

  it('[web-117] /settings shows the grouped index on a phone and on the middle tier', async () => {
    for (const width of [375, 768]) {
      media.width = width;
      const view = render('/settings');

      await waitFor(async () => {
        const index = await sideList();
        expect(within(index).getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
        expect(within(index).getAllByRole('link')).toHaveLength(SETTINGS_SECTIONS.length);
        expect(index).toHaveTextContent('· http://localhost');
      });
      expect(screen.queryByRole('navigation', { name: 'All pages' })).toBeNull();
      expect(location()).toBe('/settings');
      view.unmount();
    }
  });

  it.each([
    ['a phone', 375, 'Settings'],
    ['a desktop', 1280, 'All pages'],
  ])(
    '[web-537] the index on %s shows each section with its value and no line where there is none',
    async (_tier, width, name) => {
      media.width = width;
      world.features = [...world.features, 'settings-document'];
      render('/settings');

      const row = (label: string) =>
        within(screen.getByRole('navigation', { name })).getByRole('link', {
          name: new RegExp(`^${label}`),
        });
      await waitFor(() => {
        expect(row('Encryption')).toHaveTextContent(/Unlocked · key .{8,}/);
        expect(row('Notifications')).toHaveTextContent('Off');
        expect(row('Theme')).toHaveTextContent(/Aubergine · \w+/);
        expect(row('Machines')).toHaveTextContent('2 machines');
        expect(row('Servers')).toHaveTextContent('localhost Online');
        expect(within(row('Servers')).getByText('Online')).toHaveAttribute('data-tone', 'ok');
        expect(row('Versions')).toHaveTextContent(/Client .+, server .+/);
      });
      expect(row('Links')).toHaveTextContent(/^Links$/);
      expect(row('Agents')).toHaveTextContent(/^Agents$/);
    },
  );

  it('[web-537] the side list names the server and shows no values', async () => {
    render('/settings/account');

    await waitFor(async () => expect(await sideList()).toHaveTextContent('Settings · localhost'));
    expect(within(await sideList()).getByRole('link', { name: /^Encryption/ })).toHaveTextContent(
      /^Encryption$/,
    );
  });

  it('[web-117] ?tab= keeps older links working and feeds lead to Automation', async () => {
    const devices = render('/settings?tab=devices');
    await waitFor(() => expect(location()).toBe('/settings/devices'));
    devices.unmount();

    const projects = render('/settings?tab=projects');
    await waitFor(() => expect(location()).toBe('/settings/projects'));
    projects.unmount();

    const feeds = render('/settings?tab=feeds');
    await waitFor(() => expect(location()).toBe('/automation?view=feeds'));
    feeds.unmount();

    render('/settings/feeds');
    await waitFor(() => expect(location()).toBe('/automation?view=feeds'));
  });

  it('[web-117] an unknown settings address says so beside the side list', async () => {
    render('/settings/nothing-here');

    await settled(() => screen.queryByText('There is nothing at this address.'));
    await settled(() => screen.queryByRole('navigation', { name: 'Settings' }));
  });
});

describe('Settings on a phone', () => {
  beforeEach(() => {
    media.width = 375;
  });

  it('[web-117] a page shows Back to Settings and its title in the header and returns to the index', async () => {
    const { user } = render('/settings/devices');

    await waitFor(() => {
      const header = screen.getByRole('heading', { level: 1, name: 'Devices' }).closest('header');
      expect(header).not.toBeNull();
      expect(within(header as HTMLElement).getByRole('link', { name: 'Settings' })).toBeTruthy();
      expect(within(header as HTMLElement).queryByRole('button', { name: 'Account' })).toBeNull();
      expect(within(header as HTMLElement).queryByRole('link', { name: /^Rumo/ })).toBeNull();
    });

    await waitFor(async () => {
      const header = screen.getByRole('heading', { level: 1, name: 'Devices' }).closest('header');
      await user.click(within(header as HTMLElement).getByRole('link', { name: 'Settings' }));
      expect(location()).toBe('/settings');
    });
    await settled(() => screen.queryByRole('navigation', { name: 'Settings' }));
    await waitFor(() =>
      expect(
        within(screen.getAllByRole('banner')[0] as HTMLElement).getByRole('link', {
          name: /^Rumo/,
        }),
      ).toBeTruthy(),
    );
  });

  it('[web-072] unsaved rule edits ask before Back to Settings leaves and are lost on Discard changes', async () => {
    const { user } = render('/settings/links');
    await user.click(await screen.findByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 1'));
    await user.paste('A-(\\d+)');

    const header = screen.getByRole('heading', { level: 1, name: 'Links' }).closest('header');
    const back = () => within(header as HTMLElement).getByRole('link', { name: 'Settings' });
    await user.click(back());
    const guard = within(await screen.findByRole('dialog', { name: 'Discard changes?' }));
    expect(guard.getByText('Your edits to Links are not saved.')).toBeInTheDocument();
    await user.click(guard.getByRole('button', { name: 'Cancel' }));
    expect(location()).toBe('/settings/links');
    expect(screen.getByLabelText('Pattern 1')).toHaveValue('A-(\\d+)');

    await user.click(back());
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Discard changes?' })).getByRole('button', {
        name: 'Discard changes',
      }),
    );
    await waitFor(() => expect(location()).toBe('/settings'));
  });

  it('[web-072] browser back asks while rule edits are unsaved, keeps the page on Cancel and leaves on Discard changes', async () => {
    const { user } = render('/settings/links', {
      entries: ['/settings', '/settings/links'],
      index: 1,
    });
    await user.click(await screen.findByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 1'));
    await user.paste('A-(\\d+)');

    const askAgain = async () => {
      act(() => {
        void router.navigate(-1);
      });
      return within(await screen.findByRole('dialog', { name: 'Discard changes?' }));
    };
    const guard = await askAgain();
    expect(guard.getByText('Your edits to Links are not saved.')).toBeInTheDocument();
    await user.click(guard.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(location()).toBe('/settings/links');
    expect(screen.getByLabelText('Pattern 1')).toHaveValue('A-(\\d+)');

    await user.click(
      (await askAgain()).getByRole('button', {
        name: 'Discard changes',
      }),
    );
    await waitFor(() => expect(location()).toBe('/settings'));
  });

  it('[web-072] browser back with no edits leaves without asking', async () => {
    render('/settings/links', { entries: ['/settings', '/settings/links'], index: 1 });
    await screen.findByRole('button', { name: 'Add rule' });

    act(() => {
      void router.navigate(-1);
    });

    await waitFor(() => expect(location()).toBe('/settings'));
    expect(screen.queryByRole('dialog', { name: 'Discard changes?' })).toBeNull();
  });

  it('[web-072] a header link asks while rule edits are unsaved', async () => {
    media.width = 1280;
    const { user } = render('/settings/links');
    await user.click(await screen.findByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 1'));
    await user.paste('A-(\\d+)');

    await user.click(
      within(screen.getAllByRole('banner')[0] as HTMLElement).getByRole('link', { name: /^Board/ }),
    );

    await screen.findByRole('dialog', { name: 'Discard changes?' });
    expect(location()).toBe('/settings/links');
  });

  it('[web-072] a reload or a closed tab is warned about only while rule edits are unsaved', async () => {
    const { user } = render('/settings/titles');
    const warned = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const add = await screen.findByRole('button', { name: 'Add rule' });
    expect(warned()).toBe(false);
    await user.click(add);
    await waitFor(() => expect(warned()).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Remove rule 1' }));
    await waitFor(() => expect(warned()).toBe(false));
  });
});
