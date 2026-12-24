import { screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { THEME_NOT_OFFERED } from '../src/routes/settings/ThemePanel.js';
import { BoardWorld, frozenClock } from './board-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Status emphasis on the Theme page', () => {
  it("[web-539] changes a column of the board and follows the column's own buttons", async () => {
    const world = new BoardWorld({ session: 'not-required' });
    await world.seed({ id: 'one', title: 'A task', status: 'todo' });
    vi.stubGlobal('fetch', world.fetch);
    const { user, router } = renderApp({
      path: '/settings/theme',
      check: world.check,
      clock: frozenClock,
    });

    const choice = (column: string, name: string) =>
      within(screen.getByRole('radiogroup', { name: column })).getByRole('radio', { name });
    await screen.findByText(THEME_NOT_OFFERED);
    expect(choice('Running and Waiting', 'Full')).toBeChecked();
    expect(choice('Todo', 'Full')).toBeChecked();
    await user.click(choice('Todo', 'Narrow'));
    expect(choice('Todo', 'Narrow')).toBeChecked();

    await act(() => router.navigate('/'));
    await user.click(await screen.findByRole('button', { name: 'Full width Todo' }));
    await user.click(await screen.findByRole('button', { name: 'Collapse Needs me' }));

    await act(() => router.navigate('/settings/theme'));
    await waitFor(() => expect(choice('Todo', 'Full')).toBeChecked());
    expect(choice('Needs me', 'Hidden')).toBeChecked();

    await user.click(choice('Needs me', 'Full'));
    await act(() => router.navigate('/'));
    expect(await screen.findByRole('button', { name: 'Narrow Needs me' })).toBeInTheDocument();
  });
});

describe('Status emphasis on a phone', () => {
  it('[web-539] is not offered, since the phone board shows one column at a time', async () => {
    media.phone = true;
    const world = new BoardWorld({ session: 'not-required' });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/settings/theme', check: world.check, clock: frozenClock });

    await screen.findByText(THEME_NOT_OFFERED);
    expect(screen.queryByRole('heading', { name: 'Status emphasis' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Todo' })).toBeNull();
  });
});
