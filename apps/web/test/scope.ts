import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

export const rowNamed = (name: string): RegExp =>
  new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(,|$)`);

export const scopePill = (): Promise<HTMLElement> =>
  screen.findByRole('button', { name: /^Scope: / });

export const openScope = async (user: UserEvent): Promise<HTMLElement> => {
  await user.click(await scopePill());
  return screen.findByRole('dialog', { name: 'Scope' });
};

export const column = (menu: HTMLElement, name: string | RegExp): Promise<HTMLElement> =>
  within(menu).findByRole('region', { name });

export const pickRow = async (
  user: UserEvent,
  inColumn: HTMLElement,
  name: string,
): Promise<void> => {
  await user.click(await within(inColumn).findByRole('button', { name: rowNamed(name) }));
};

export const closeScope = async (user: UserEvent): Promise<void> => {
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Scope' })).toBeNull());
};

export const chooseProject = async (user: UserEvent, name: string): Promise<void> => {
  await pickRow(user, await column(await openScope(user), 'Project'), name);
  await closeScope(user);
};

export const chooseEpic = async (user: UserEvent, name: string): Promise<void> => {
  await pickRow(user, await column(await openScope(user), /^Epic/), name);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Scope' })).toBeNull());
};

export const chooseServer = async (user: UserEvent, name: string): Promise<void> => {
  await pickRow(user, await column(await openScope(user), 'Server'), name);
  await closeScope(user);
};
