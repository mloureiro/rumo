import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { LoadFailed, loadFailed } from '../src/components/index.js';

interface Gate {
  readonly answer: Promise<string>;
  readonly resolve: (value: string) => void;
  readonly reject: () => void;
}

const gate = (): Gate => {
  let resolve: (value: string) => void = () => undefined;
  let reject: () => void = () => undefined;
  const answer = new Promise<string>((ok, no) => {
    resolve = ok;
    reject = () => no(new Error('down'));
  });
  return { answer, resolve, reject };
};

const open = async (answers: readonly Promise<string>[]) => {
  const pending = [...answers];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const List = (): ReactNode => {
    const query = useQuery({
      queryKey: ['list'],
      queryFn: () => pending.shift() ?? Promise.reject(new Error('no answer')),
    });
    if (loadFailed(query)) {
      return createElement(LoadFailed, {
        onRetry: () => query.refetch(),
        children: 'The list could not be loaded.',
      });
    }
    return createElement('p', null, query.data ?? 'Loading');
  };
  const user = userEvent.setup();
  render(
    createElement(
      MantineProvider,
      { env: 'test' },
      createElement(
        QueryClientProvider,
        { client },
        createElement('div', { id: 'page-start', tabIndex: -1 }),
        createElement(List),
      ),
    ),
  );
  const notice = await screen.findByRole('alert');
  return { user, notice, tryAgain: screen.getByRole('button', { name: 'Try again' }) };
};

describe('LoadFailed', () => {
  it('[web-313] keeps the same notice on screen, busy, while a retry loads and after it fails again', async () => {
    const retry = gate();
    const { user, notice, tryAgain } = await open([
      Promise.reject(new Error('down')),
      retry.answer,
    ]);

    await user.click(tryAgain);

    expect(screen.getByRole('alert')).toBe(notice);
    expect(screen.getByRole('button', { name: 'Try again' })).toBe(tryAgain);
    expect(tryAgain).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText('Loading')).toBeNull();

    retry.reject();
    await waitFor(() => expect(tryAgain).not.toHaveAttribute('aria-disabled'));
    expect(screen.getByRole('alert')).toBe(notice);
    expect(tryAgain).toHaveFocus();
  });

  it('[web-313] moves focus to the start of the page when the list arrives while Try again holds it', async () => {
    const retry = gate();
    const { user, tryAgain } = await open([Promise.reject(new Error('down')), retry.answer]);

    await user.click(tryAgain);
    retry.resolve('The list');

    expect(await screen.findByText('The list')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.getElementById('page-start')).toHaveFocus();
  });
});
