import { Menu } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { LockSimple } from '../components/icons.js';
import { useToasts } from '../components/toasts.js';
import { useKeys } from './KeysProvider.js';

export function LockMenuItem(): ReactNode {
  const { lock } = useKeys();
  const toasts = useToasts();
  const [busy, setBusy] = useState(false);
  return (
    <Menu.Item
      leftSection={<LockSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        lock()
          .catch((error: unknown) =>
            toasts.push(error instanceof Error ? error.message : 'Locking failed.'),
          )
          .finally(() => setBusy(false));
      }}
    >
      Lock
    </Menu.Item>
  );
}
