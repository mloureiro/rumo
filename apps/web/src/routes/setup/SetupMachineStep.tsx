import { Button } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { ArrowsClockwise, CircleNotch } from '../../components/icons.js';
import { IssueMachineForm } from '../settings/IssueMachineForm.js';
import { useMachineActions } from '../settings/machine-data.js';
import type { IssuedToken } from '../settings/TokenShown.js';

const ICON = 'var(--rumo-icon-md)';

export function WaitHint(props: { readonly children: ReactNode }): ReactNode {
  return (
    <span className="rumo-setup-hint" role="status">
      <CircleNotch className="rumo-setup-spin" size={ICON} weight="bold" aria-hidden="true" />
      {props.children}
    </span>
  );
}

export function SetupMachineStep(props: { readonly waitingFor: string | null }): ReactNode {
  const actions = useMachineActions();
  const [shown, setShown] = useState<IssuedToken | null>(null);
  const [reissuing, setReissuing] = useState(false);
  if (actions === null) return null;

  const name = shown?.name ?? props.waitingFor;
  const reveal = (token: IssuedToken): void => {
    setShown(token);
    setReissuing(false);
  };

  if (name === null) {
    return (
      <>
        <p>
          A machine runs the tasks with Claude Code. Name the computer that will run them; this Mac
          is fine.
        </p>
        <IssueMachineForm
          request={{ kind: 'add' }}
          issue={actions.issue}
          onClose={() => undefined}
          shown={null}
          onShown={reveal}
          layout="inline"
        />
      </>
    );
  }

  return (
    <>
      {shown === null ? (
        <p>
          <strong>{name} is added</strong> but has not connected yet. Its token was shown once; make
          a new one if you lost it.
        </p>
      ) : (
        <p>
          <strong>{name} is added.</strong> Give it these two values. They are shown once.
        </p>
      )}
      {reissuing ? (
        <>
          <IssueMachineForm
            request={{ kind: 'reissue', name }}
            issue={actions.issue}
            onClose={() => setReissuing(false)}
            shown={null}
            onShown={reveal}
            layout="inline"
          />
          <div className="rumo-setup-actions">
            <Button variant="subtle" color="var(--rumo-text)" onClick={() => setReissuing(false)}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          {shown === null ? null : (
            <IssueMachineForm
              request={{ kind: 'add' }}
              issue={actions.issue}
              onClose={() => undefined}
              shown={shown}
              onShown={reveal}
              layout="inline"
            />
          )}
          <div className="rumo-setup-actions">
            <WaitHint>Waiting for {name} to connect…</WaitHint>
            <Button
              variant="default"
              leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
              onClick={() => setReissuing(true)}
            >
              New token
            </Button>
          </div>
        </>
      )}
    </>
  );
}
