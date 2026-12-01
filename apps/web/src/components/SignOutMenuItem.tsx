import { Menu } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { useServers } from '../servers/index.js';
import { useSession } from '../session/SessionProvider.js';
import { DANGER_MENU_ITEM } from './danger-menu-item.js';
import { SignOut } from './icons.js';
import { useToasts } from './toasts.js';

export function SignOutMenuItem(): ReactNode {
  const { active } = useServers();
  const session = useSession();
  const toasts = useToasts();
  const [busy, setBusy] = useState(false);
  if (active === null) return null;
  return (
    <Menu.Item
      {...DANGER_MENU_ITEM}
      leftSection={<SignOut size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        session
          .signOut(active.id)
          .catch((error: unknown) =>
            toasts.push(error instanceof Error ? error.message : 'Signing out failed.'),
          )
          .finally(() => setBusy(false));
      }}
    >
      Sign out
    </Menu.Item>
  );
}
