import { Menu } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { useServers } from '../servers/index.js';
import { useSession } from '../session/SessionProvider.js';
import { DANGER_MENU_ITEM } from './danger-menu-item.js';
import { failureReason } from './failure-reason.js';
import { FormFailure } from './FormFailure.js';
import { SignOut } from './icons.js';
import { useToasts } from './toasts.js';

export function SignOutMenuItem(props: { readonly onDone: () => void }): ReactNode {
  const { active } = useServers();
  const session = useSession();
  const toasts = useToasts();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (active === null) return null;
  return (
    <>
      <Menu.Item
        {...DANGER_MENU_ITEM}
        closeMenuOnClick={false}
        leftSection={<SignOut size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFailure(null);
          session
            .signOut(active.id)
            .then(props.onDone, (error: unknown) => {
              const reason = failureReason(error, 'Signing out failed.');
              setFailure(reason);
              toasts.push(reason, 'brief');
            })
            .finally(() => setBusy(false));
        }}
      >
        Sign out
      </Menu.Item>
      {failure === null ? null : (
        <div className="rumo-menu-failure rumo-failure-start">
          <FormFailure reason={failure} />
        </div>
      )}
    </>
  );
}
