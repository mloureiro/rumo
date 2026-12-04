import { screen } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;

export async function chooseTaskMenuItem(user: User, name: string): Promise<void> {
  await user.click(await screen.findByRole('button', { name: /^Task( actions menu)?$/ }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

export async function taskMenuItems(user: User): Promise<readonly string[]> {
  const trigger = screen.queryByRole('button', { name: /^Task( actions menu)?$/ });
  if (trigger === null) return [];
  await user.click(trigger);
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '');
}
