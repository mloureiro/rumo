import { Menu } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { useServers } from '../servers/index.js';
import { useSession } from '../session/SessionProvider.js';
import { DANGER_MENU_ITEM } from './danger-menu-item.js';
import { FormFailure } from './FormFailure.js';
import { SignOut } from './icons.js';
import { failureSentence } from './request-failure.js';
import { useFailure } from './use-failure.js';

export function SignOutMenuItem(props: { readonly onDone: () => void }): ReactNode {
  const { active } = useServers();
  const session = useSession();
  const { failure, report, clear } = useFailure();
  const [busy, setBusy] = useState(false);
  if (active === null) return null;
  return (
    <>
      <Menu.Item
        {...DANGER_MENU_ITEM}
        closeMenuOnClick={false}
        leftSection={<SignOut size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        {...(busy ? { 'aria-disabled': true, 'data-disabled': true } : {})}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          clear();
          session
            .signOut(active.id)
            .then(props.onDone, (error: unknown) =>
              report(failureSentence('Signing out failed.', error)),
            )
            .finally(() => setBusy(false));
        }}
      >
        Sign out
      </Menu.Item>
      {failure === null ? null : (
        <div className="rumo-menu-failure rumo-failure-start">
          <FormFailure reason={failure.sentence} />
        </div>
      )}
    </>
  );
}
