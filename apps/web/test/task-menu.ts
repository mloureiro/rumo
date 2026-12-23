import { screen } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;

const MENU_TRIGGER = 'Task actions menu';

export async function chooseTaskMenuItem(user: User, name: string): Promise<void> {
  await user.click(await screen.findByRole('button', { name: MENU_TRIGGER }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

export async function taskMenuItems(user: User): Promise<readonly string[]> {
  await user.click(await screen.findByRole('button', { name: MENU_TRIGGER }));
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '');
}
