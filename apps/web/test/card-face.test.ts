import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';
import { createElement, type ComponentProps } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { CardFace } from '../src/routes/board/CardFace.js';
import { UNREADABLE_TITLE } from '../src/tasks/card-model.js';
import { FROZEN_NOW, hours, isoAt } from './board-world.js';
import { cardOf } from './card-of.js';

type Props = ComponentProps<typeof CardFace>;

const show = (props: Pick<Props, 'card'> & Partial<Props>) =>
  render(
    createElement(
      MantineProvider,
      { env: 'test' },
      createElement(
        MemoryRouter,
        null,
        createElement(CardFace, {
          now: FROZEN_NOW,
          projectName: null,
          serverName: null,
          usageHoldUntil: null,
          offline: null,
          ...props,
        }),
      ),
    ),
  );

const context = (percent: number) => ({ used: 1, limit: { window: 200_000, percent } });
const lastNote = {
  createdAt: isoAt(-hours(2)),
  preview: null,
  author: 'agent',
  kind: 'comment',
} as const;

describe('the three zones of a card', () => {
  it('[web-492] the labels take the place of a project name, and only then', async () => {
    const card = await cardOf({ status: 'todo' }, { labels: ['infra', 'api', 'web'] });
    const { unmount } = show({ card });
    expect(screen.getByTitle('infra, api, web')).toHaveTextContent('infra+2');
    unmount();

    show({ card, projectName: 'Home' });
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.queryByTitle('infra, api, web')).not.toBeInTheDocument();
  });

  it.each([
    [79.9, null],
    [80, '80 % context'],
    [92.6, '92 % context'],
  ] as const)('[web-492] a last run at %s %% of the context says %s', async (percent, said) => {
    show({ card: await cardOf({ status: 'done' }, { context: context(percent) }) });
    expect(screen.queryByText(/context$/)?.textContent ?? null).toBe(said);
  });

  it.each([
    ['needs-me', true],
    ['done', true],
    ['running', false],
    ['waiting', false],
    ['todo', false],
  ] as const)('[web-492] the age of a %s card shows: %s', async (status, shown) => {
    show({ card: await cardOf({ status, lastNote }) });
    expect(screen.queryByText('2 h ago') !== null).toBe(shown);
  });

  it('[web-492] a closed card shows its age, whatever status it kept', async () => {
    show({ card: await cardOf({ status: 'todo', closed: true, lastNote }) });
    expect(screen.getByText('2 h ago')).toBeInTheDocument();
  });

  it('[web-492] a parent links to its proposals, an agent-started card has its mark and an unseen one its dot', async () => {
    const card = await cardOf({ status: 'todo', createdBy: 'agent' }, { proposals: 2 });
    show({ card, unseen: true });

    expect(screen.getByRole('link', { name: '2 proposed, open them in List' })).toHaveAttribute(
      'href',
      '/list?status=proposals',
    );
    expect(screen.getByRole('img', { name: 'Started by agent' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Not seen' })).toBeInTheDocument();
  });

  it('[web-492] an unreadable title is named as such, and a card with nothing to say is only its title', async () => {
    const { container } = show({
      card: await cardOf({ status: 'todo' }, { title: UNREADABLE_TITLE }),
    });

    expect(screen.getByRole('link', { name: UNREADABLE_TITLE })).toHaveAttribute(
      'data-unreadable',
      'true',
    );
    expect(container.querySelector('article')?.children).toHaveLength(1);
  });

  it('[web-493] the description holds the full reason, the offline sentence and all labels, and the line opens by tap', async () => {
    const card = await cardOf(
      { status: 'todo', machine: 'mac' },
      { labels: ['infra', 'api'], blockers: [{ id: 'a', title: 'Ship', status: 'running' }] },
    );
    const { container } = show({
      card,
      offline: {
        lastSeenAt: FROZEN_NOW - hours(3),
        stopped: null,
        running: false,
        overPause: false,
      },
    });

    const sentence = 'mac is offline, last seen 3 h ago. This task waits for it.';
    expect(screen.getByRole('link', { name: 'x' })).toHaveAccessibleDescription(
      `Waits for Ship (Running). ${sentence} Labels: infra, api.`,
    );
    const line = container.querySelector('[data-offline]');
    expect(line).toHaveTextContent('Waits for Ship');
    expect(line).toHaveAttribute('tabindex', '0');
    expect(line).toHaveAccessibleDescription(`Waits for Ship (Running). ${sentence}`);
    expect(screen.queryByRole('img', { name: 'offline' })).not.toBeInTheDocument();
  });

  it.each([
    ['Question: Retry?', { openQuestion: true }, 'Retry?'],
    [
      'Run failed: The run failed.',
      { lastNote: { ...lastNote, author: 'system', kind: 'event' } },
      'The run failed.',
    ],
  ] as const)('[web-493] the description says "%s"', async (spoken, task, note) => {
    show({ card: await cardOf({ status: 'needs-me', ...task }, { note }) });
    expect(screen.getByRole('link', { name: 'x' })).toHaveAccessibleDescription(spoken);
  });
});
