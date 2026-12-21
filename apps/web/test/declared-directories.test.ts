import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useDeclaredDirectories } from '../src/projects/declared-directories.js';

const { page } = vi.hoisted(() => ({
  page: {
    features: ['directories'],
    base: ['server'],
    keys: null,
    answers: [] as (() => Promise<{ directories: [] }>)[],
    requests: 0,
    call: async (): Promise<{ directories: [] }> => {
      page.requests += 1;
      const answer = page.answers.shift();
      return answer === undefined ? { directories: [] } : answer();
    },
  },
}));

vi.mock('../src/pages/index.js', () => ({ usePage: () => page }));

describe('useDeclaredDirectories', () => {
  it('[web-313] a retry pressed while a failed listing is being fetched again waits for that fetch', async () => {
    let release: () => void = () => undefined;
    page.requests = 0;
    page.answers = [
      () => Promise.reject(new Error('down')),
      () =>
        new Promise((resolve) => {
          release = () => resolve({ directories: [] });
        }),
    ];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }): ReactNode =>
      createElement(QueryClientProvider, { client }, children);
    const { result } = renderHook(() => useDeclaredDirectories(['laptop']), { wrapper });
    await waitFor(() => expect(result.current.failed).toBe(true));

    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = result.current.retry();
    });
    await waitFor(() => expect(page.requests).toBe(2));
    expect(result.current.failed).toBe(true);

    let secondSettled = false;
    await act(async () => {
      void result.current.retry().then(() => {
        secondSettled = true;
      });
      await Promise.resolve();
    });
    expect(secondSettled).toBe(false);

    await act(async () => {
      release();
      await first;
    });
    await waitFor(() => expect(secondSettled).toBe(true));
    await waitFor(() => expect(result.current.failed).toBe(false));
    expect(page.requests).toBe(2);
  });
});
