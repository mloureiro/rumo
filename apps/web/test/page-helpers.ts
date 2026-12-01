import { act, screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

export const openTab = async (user: UserEvent, name: string): Promise<void> => {
  await waitFor(async () => {
    const tab = await screen.findByRole('tab', { name });
    if (tab.getAttribute('aria-selected') !== 'true') await user.click(tab);
    expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
  });
};

export const rowOf = async (text: string): Promise<HTMLElement> => {
  const row = (await screen.findByText(text)).closest('li');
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
