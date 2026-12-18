import { Menu } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { failureReason } from '../components/failure-reason.js';
import { FormFailure } from '../components/FormFailure.js';
import { LockSimple } from '../components/icons.js';
import { useFailure } from '../components/use-failure.js';
import { useKeys } from './KeysProvider.js';

export function LockMenuItem(props: { readonly onDone: () => void }): ReactNode {
  const { lock } = useKeys();
  const { failure, report, clear } = useFailure();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Menu.Item
        closeMenuOnClick={false}
        leftSection={<LockSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        {...(busy ? { 'aria-disabled': true, 'data-disabled': true } : {})}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          clear();
          lock()
            .then(props.onDone, (error: unknown) => report(failureReason(error, 'Locking failed.')))
            .finally(() => setBusy(false));
        }}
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
