import { screen, waitFor } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;

const MENU_TRIGGER = 'Task actions menu';
const HEADER_BUTTONS = ['Fork', 'Edit prompt', 'Transcript'] as const;

export async function chooseTaskMenuItem(user: User, name: string): Promise<void> {
  const direct = await waitFor(() => {
    const button = screen.queryByRole('button', { name });
    if (button === null && screen.queryByRole('button', { name: MENU_TRIGGER }) === null) {
      throw new Error(`neither a ${name} button nor the Task menu is shown`);
    }
    return button;
  });
  if (direct !== null) {
    await user.click(direct);
    return;
  }
  await user.click(await screen.findByRole('button', { name: MENU_TRIGGER }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

export async function taskMenuItems(user: User): Promise<readonly string[]> {
  const trigger = screen.queryByRole('button', { name: MENU_TRIGGER });
  if (trigger === null) {
    return HEADER_BUTTONS.filter((name) => screen.queryByRole('button', { name }) !== null);
  }
  await user.click(trigger);
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '');
}
