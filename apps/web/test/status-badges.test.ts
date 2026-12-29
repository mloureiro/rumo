import { TASK_STATUSES } from '@rumo/contract';
import { MantineProvider, Paper } from '@mantine/core';
import { render as renderNode, screen, within } from '@testing-library/react';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATUS_LOOKS } from '../src/components/badge-maps.js';
import { PriorityBadge, StatusBadge, type BadgeStatus } from '../src/components/index.js';
import { frozenClock } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { DEVICE_KIND_LOOKS } from '../src/routes/settings/account-model.js';
import { PRESENCE_LOOKS } from '../src/routes/settings/machine-looks.js';
import { renderApp } from './render.js';
import { theme } from '../src/theme/index.js';
import { PROJECT_HOME, TaskWorld } from './task-world.js';

const LABELS: Record<BadgeStatus, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  waiting: 'Waiting',
  running: 'Running',
  'needs-me': 'Needs me',
  done: 'Done',
  closed: 'Closed',
  paused: 'Paused',
  ended: 'Ended',
};

const BorderedPaper = Paper as unknown as ComponentType<{
  withBorder: boolean;
  id: string;
  children?: ReactNode;
}>;

const inMantine = (node: ReturnType<typeof createElement>) =>
  renderNode(createElement(MantineProvider, { env: 'test', theme }, node));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('badges', () => {
  it('[web-107] every status shows its sentence-case word and one decorative icon', () => {
    const statuses = [...TASK_STATUSES, 'closed', 'paused', 'ended'] as const;
    for (const status of statuses) {
      const { container, unmount } = inMantine(createElement(StatusBadge, { status }));

      expect(container.querySelector('.mantine-Badge-root')).toHaveTextContent(
        new RegExp(`^${LABELS[status]}$`),
      );
      const icons = container.querySelectorAll('svg');
      expect(icons).toHaveLength(1);
      expect(icons[0]).toHaveAttribute('aria-hidden', 'true');
      unmount();
    }
  });

  it.each(['closed', 'paused', 'ended'] as const)(
    '[web-107] %s takes the closed tone, apart from the Backlog one',
    (status) => {
      expect(STATUS_LOOKS[status].color).toBe('var(--rumo-status-closed)');
      expect(STATUS_LOOKS[status].background).toBe('var(--rumo-status-closed-subtle)');
      expect(STATUS_LOOKS.backlog.color).toBe('var(--rumo-status-backlog)');
    },
  );

  it.each([
    PRESENCE_LOOKS.Offline,
    PRESENCE_LOOKS['Never seen'],
    DEVICE_KIND_LOOKS.session,
    DEVICE_KIND_LOOKS.paired,
    DEVICE_KIND_LOOKS.machine,
  ])('[web-107] the quiet $label mark takes the closed tone', (look) => {
    expect(look.color).toBe('var(--rumo-status-closed)');
    expect(look.background).toBe('var(--rumo-status-closed-subtle)');
  });

  it('[web-107] the status badge never upper-cases its label', () => {
    inMantine(createElement(StatusBadge, { status: 'needs-me' }));
    const badge = screen.getByText('Needs me').closest('.mantine-Badge-root');
    expect(badge).not.toBeNull();
    expect(getComputedStyle(badge as Element).textTransform).toBe('none');
  });

  it('[web-107] the badge keeps its full label in a pill of the label size and bordered surfaces use the subtle border', () => {
    inMantine(
      createElement(
        BorderedPaper,
        { withBorder: true, id: 'surface' },
        createElement(StatusBadge, { status: 'needs-me' }),
      ),
    );
    const badge = screen.getByText('Needs me').closest<HTMLElement>('.mantine-Badge-root');
    expect(badge?.style.getPropertyValue('--badge-fz')).toBe('var(--rumo-text-label)');
    expect(badge?.style.minWidth).toBe('max-content');
    expect(document.getElementById('surface')?.style.getPropertyValue('--paper-border-color')).toBe(
      'var(--rumo-border-subtle)',
    );
  });

  it('[web-107] Needs me is soft and a priority is a small tag without an edge', () => {
    expect(STATUS_LOOKS['needs-me'].background).toBe('var(--rumo-status-needs-me-subtle)');
    inMantine(createElement(PriorityBadge, { priority: 'high' }));
    const tag = screen.getByText('High').closest<HTMLElement>('.mantine-Badge-root');
    expect(tag?.style.getPropertyValue('--badge-bd')).toBe('none');
    expect(tag?.style.getPropertyValue('--badge-radius')).toBe('var(--rumo-radius-sm)');
  });

  it('[web-107] priority shows for urgent and high and is absent for normal and low', () => {
    for (const priority of ['urgent', 'high'] as const) {
      const { container, unmount } = inMantine(createElement(PriorityBadge, { priority }));
      expect(container.querySelector('.mantine-Badge-root')).toHaveTextContent(
        new RegExp(`^${priority === 'urgent' ? 'Urgent' : 'High'}$`),
      );
      expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
      unmount();
    }
    for (const priority of ['normal', 'low'] as const) {
      const { container, unmount } = inMantine(createElement(PriorityBadge, { priority }));
      expect(container.querySelector('.mantine-Badge-root')).toBeNull();
      unmount();
    }
  });
});

describe('where the badges appear', () => {
  let tasks: TaskWorld;
  let pages: PagesWorld;

  beforeEach(() => {
    tasks = new TaskWorld({ session: 'not-required' });
    tasks.features = ['projects'];
    tasks.projects = [{ id: PROJECT_HOME, name: 'Home' }];
    pages = new PagesWorld({ session: 'not-required' });
    pages.features = ['schedules', 'projects'];
  });

  it('[web-107] the task page shows the status at the top and the priority in Details', async () => {
    await tasks.seed({
      id: 't1',
      title: 'Ship the badge',
      status: 'needs-me',
      overrides: { priority: 'urgent' },
    });
    vi.stubGlobal('fetch', tasks.fetch);
    renderApp({ path: '/tasks/t1', check: tasks.check, clock: frozenClock });

    const status = await screen.findByRole('status', { name: 'Task status' });
    expect(status).toHaveTextContent('Needs me');
    expect(
      within(screen.getByRole('complementary', { name: 'Details' })).getByRole('combobox', {
        name: 'Priority: Urgent',
      }),
    ).toBeInTheDocument();
  });

  it('[web-107] a closed List row shows the status word, never the raw value', async () => {
    await pages.seedTask({
      id: '77777777-7777-4777-8777-777777777771',
      title: 'Shipped',
      status: 'done',
      overrides: { closed: true, priority: 'urgent' },
    });
    vi.stubGlobal('fetch', pages.fetch);
    renderApp({ path: '/list?status=closed', check: pages.check, clock: frozenClock });

    const row = (await screen.findByText('Shipped')).closest('li') as HTMLElement;
    expect(within(row).getByText('Done')).toBeInTheDocument();
    expect(within(row).queryByText('done')).not.toBeInTheDocument();
  });

  it('[web-107] a paused urgent schedule shows Paused and its priority', async () => {
    await pages.seedSchedule({
      id: '66666666-6666-4666-8666-666666666661',
      title: 'Nightly build',
      paused: true,
      priority: 'urgent',
    });
    vi.stubGlobal('fetch', pages.fetch);
    renderApp({ path: '/automation', check: pages.check, clock: frozenClock });

    const row = (await screen.findByText('Nightly build')).closest('li') as HTMLElement;
    expect(within(row).getByText('Paused')).toBeInTheDocument();
    expect(within(row).getByText('Urgent')).toBeInTheDocument();
  });
});
