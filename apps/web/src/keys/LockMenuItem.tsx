import { Menu } from '@mantine/core';
import type { ReactNode } from 'react';

import { FormFailure } from '../components/FormFailure.js';
import { LockSimple } from '../components/icons.js';
import { useLock } from './use-lock.js';

export function LockMenuItem(props: { readonly onDone: () => void }): ReactNode {
  const { busy, failure, lock } = useLock(props.onDone);
  return (
    <>
      <Menu.Item
        closeMenuOnClick={false}
        leftSection={<LockSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        {...(busy ? { 'aria-disabled': true, 'data-disabled': true } : {})}
        onClick={lock}
      >
        Lock
      </Menu.Item>
      {failure === null ? null : (
        <div className="rumo-menu-failure rumo-failure-start">
          <FormFailure reason={failure.sentence} />
        </div>
      )}
    </>
  );
}
