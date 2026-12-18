import { Menu } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { failureReason } from '../components/failure-reason.js';
import { FormFailure } from '../components/FormFailure.js';
import { LockSimple } from '../components/icons.js';
import { useToasts } from '../components/toasts.js';
import { useKeys } from './KeysProvider.js';

export function LockMenuItem(props: { readonly onDone: () => void }): ReactNode {
  const { lock } = useKeys();
  const toasts = useToasts();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <>
      <Menu.Item
        closeMenuOnClick={false}
        leftSection={<LockSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFailure(null);
          lock()
            .then(props.onDone, (error: unknown) => {
              const reason = failureReason(error, 'Locking failed.');
              setFailure(reason);
              toasts.push(reason, 'brief');
            })
            .finally(() => setBusy(false));
        }}
      >
        Lock
      </Menu.Item>
      {failure === null ? null : (
        <div className="rumo-menu-failure rumo-failure-start">
          <FormFailure reason={failure} />
        </div>
      )}
    </>
  );
}
