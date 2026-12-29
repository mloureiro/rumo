import { act, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

export const openSettings = async (user: UserEvent, page: string): Promise<void> => {
  const name = new RegExp(`^${page}\\b`);
  await waitFor(async () => {
    const nav = await screen.findByRole('navigation', { name: 'Settings' });
    const link = within(nav).getByRole('link', { name });
    if (link.getAttribute('aria-current') !== 'page') await user.click(link);
    expect(
      within(screen.getByRole('navigation', { name: 'Settings' })).getByRole('link', { name }),
    ).toHaveAttribute('aria-current', 'page');
  });
};

export const toastOf = (): HTMLElement => {
  const toast = screen
    .getAllByRole('alert')
    .find((alert) => alert.closest('.rumo-toasts') !== null);
  if (toast === undefined) throw new Error('no toast on screen');
  return toast;
};

export const inPlace = async (text: string | RegExp): Promise<HTMLElement> => {
  const found = await screen.findAllByText(text);
  const places = found.filter((element) => element.closest('.rumo-toasts') === null);
  if (places.length !== 1) throw new Error(`expected one place for ${String(text)}`);
  return places[0] as HTMLElement;
};

export const rowOf = async (text: string): Promise<HTMLElement> => {
  const row = (await screen.findByText(text)).closest<HTMLElement>('li, tr');
  if (row === null) throw new Error(`no row for ${text}`);
  return row;
};

export const chooseFromAccountMenu = async (
  user: UserEvent,
  name: string | RegExp,
  role: 'menuitem' | 'menuitemradio' = 'menuitem',
): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: 'Account' }));
  await user.click(await screen.findByRole(role, { name }));
};

export const lockBehindDialogs = async (): Promise<void> => {
  await act(async () => screen.getByRole('button', { name: 'Account', hidden: true }).click());
  await act(async () =>
    (await screen.findByRole('menuitem', { name: 'Lock', hidden: true })).click(),
  );
};

export const openMachine = async (user: UserEvent, name: string): Promise<void> => {
  const nav = await screen.findByRole('navigation', { name: 'Settings' });
  await user.click(within(nav).getByRole('link', { name: /^Machines\b/ }));
  await user.click(await screen.findByRole('link', { name: new RegExp(`^${name}\\b`) }));
  await screen.findByRole('heading', { level: 1, name });
};
