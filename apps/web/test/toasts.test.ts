import { MantineProvider } from '@mantine/core';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider, Toasts, createToastHub, useFailure } from '../src/components/index.js';
import { BRIEF_TOAST_MS as BRIEF_MS } from '../src/components/toasts.js';

const mount = () => {
  const hub = createToastHub();
  render(
    createElement(
      MantineProvider,
      { env: 'test' },
      createElement(ToastProvider, { hub, children: createElement(Toasts) }),
    ),
  );
  const user = userEvent.setup();
  return { hub, user };
};

const elapse = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('toasts', () => {
  it('[web-235] a brief toast is a danger notice and is gone 6 seconds after it shows', async () => {
    const { hub } = mount();
    act(() => hub.push('The task was not saved.', 'brief'));
    const toast = screen.getByRole('alert');
    expect(toast).toHaveTextContent('The task was not saved.');
    expect(toast).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();

    await elapse(BRIEF_MS - 1000);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await elapse(1000);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-235] a brief toast waits while the pointer is over it or focus is on Dismiss, then leaves 6 seconds after both are gone', async () => {
    const { hub, user } = mount();
    act(() => hub.push('The task was not saved.', 'brief'));
    await user.hover(screen.getByRole('alert'));
    await elapse(BRIEF_MS * 2);
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => screen.getByRole('button', { name: 'Dismiss' }).focus());
    await user.unhover(screen.getByRole('alert'));
    await elapse(BRIEF_MS * 2);
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => screen.getByRole('button', { name: 'Dismiss' }).blur());
    await elapse(BRIEF_MS - 1000);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await elapse(1000);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-235] a lasting toast is still there after 6 seconds and leaves on Dismiss', async () => {
    const { hub, user } = mount();
    act(() => hub.push('The icon was not remembered.', 'lasting'));
    await elapse(BRIEF_MS * 3);
    expect(screen.getByRole('alert')).toHaveTextContent('The icon was not remembered.');
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-235] a newer toast replaces a brief one and keeps a lasting one', async () => {
    const { hub } = mount();
    act(() => hub.push('first brief', 'brief'));
    act(() => hub.push('second brief', 'brief'));
    expect(screen.getAllByRole('alert').map((toast) => toast.textContent)).toEqual([
      expect.stringContaining('second brief'),
    ]);

    act(() => hub.push('stays', 'lasting'));
    act(() => hub.push('third brief', 'brief'));
    expect(screen.getAllByRole('alert').map((toast) => toast.textContent)).toEqual([
      expect.stringContaining('stays'),
      expect.stringContaining('third brief'),
    ]);

    act(() => hub.push('another lasting', 'lasting'));
    expect(screen.getAllByRole('alert').map((toast) => toast.textContent)).toEqual([
      expect.stringContaining('stays'),
      expect.stringContaining('another lasting'),
    ]);
  });

  it('[web-235] a reported failure holds its sentence for the place and raises the same sentence as a brief toast, and clearing leaves the toast', () => {
    const hub = createToastHub();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ToastProvider, { hub, children });
    const { result } = renderHook(() => useFailure<string>(), { wrapper });

    act(() =>
      result.current.report('Pause could not be sent. The server refused the request.', 'feed-1'),
    );
    expect(result.current.failure).toEqual({
      key: 'feed-1',
      sentence: 'Pause could not be sent. The server refused the request.',
    });
    expect(hub.snapshot()).toEqual([
      expect.objectContaining({
        message: 'Pause could not be sent. The server refused the request.',
        life: 'brief',
      }),
    ]);

    act(() => result.current.clear());
    expect(result.current.failure).toBeNull();
    expect(hub.snapshot()).toHaveLength(1);
  });

  it('[web-235] a noted failure holds its sentence for the place and raises no toast', () => {
    const hub = createToastHub();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ToastProvider, { hub, children });
    const { result } = renderHook(() => useFailure<string>(), { wrapper });

    act(() => result.current.note('Wrong passphrase.', 'passphrase'));
    expect(result.current.failure).toEqual({ key: 'passphrase', sentence: 'Wrong passphrase.' });
    expect(hub.snapshot()).toEqual([]);
  });
});
