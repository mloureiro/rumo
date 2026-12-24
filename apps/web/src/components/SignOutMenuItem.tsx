import { Menu } from '@mantine/core';
import type { ReactNode } from 'react';

import { DANGER_MENU_ITEM } from './danger-menu-item.js';
import { FormFailure } from './FormFailure.js';
import { SignOut } from './icons.js';
import { useSignOut } from './use-sign-out.js';

export function SignOutMenuItem(props: { readonly onDone: () => void }): ReactNode {
  const { busy, failure, signOut } = useSignOut(props.onDone);
  return (
    <>
      <Menu.Item
        {...DANGER_MENU_ITEM}
        closeMenuOnClick={false}
        leftSection={<SignOut size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        {...(busy ? { 'aria-disabled': true, 'data-disabled': true } : {})}
        onClick={signOut}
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
