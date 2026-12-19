import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderApp, testEnvironment } from './render.js';

vi.mock('../src/routes/board/index.js', () => ({
  BoardPage: () => {
    throw new Error('the board crashed');
  },
}));

describe('error boundary', () => {
  it('[web-010] a crashing page shows an error panel with Reload and keeps the header', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const environment = testEnvironment();
    const { user } = renderApp({ environment });
    const panel = await screen.findByRole('alert');
    expect(panel).toHaveTextContent(/something went wrong/i);
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reload' }));
    expect(environment.reload).toHaveBeenCalledOnce();
  });

  it("[web-170] a crashed page's panel is one danger notice holding its title and its sentence", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderApp();
    const panel = await screen.findByRole('alert');
    expect(panel).toHaveAttribute('data-tone', 'danger');
    expect(panel).toHaveTextContent('Something went wrong');
    expect(panel).toHaveTextContent('This page stopped working. Reloading usually fixes it.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('[web-233] Reload carries a hidden leading icon and keeps its name', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderApp();
    const reload = await screen.findByRole('button', { name: 'Reload' });
    expect(reload.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('[web-010] navigating to another page clears the panel', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { user } = renderApp();
    await screen.findByRole('alert');
    await user.click(screen.getByRole('link', { name: 'Automation' }));
    expect(await screen.findByRole('heading', { name: 'Automation' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
