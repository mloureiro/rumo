import { Button } from '@mantine/core';
import type { KeyboardEvent, ReactNode } from 'react';

import { FormFailure } from './FormFailure.js';
import { SignOut } from './icons.js';
import { isSubmitKey, submitKeys } from './platform.js';
import { useAccount } from './use-account.js';
import { useSignOut } from './use-sign-out.js';

export const GATE_FIELD_ORDER: ('label' | 'input' | 'description' | 'error')[] = [
  'label',
  'input',
  'description',
  'error',
];

export function pressSubmit(event: KeyboardEvent<HTMLFormElement>): void {
  if (!isSubmitKey(event) || event.defaultPrevented) return;
  event.preventDefault();
  event.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
}

export function GateActions(props: {
  readonly keys?: boolean;
  readonly reason?: string | null;
  readonly reasonId?: string;
  readonly children: ReactNode;
}): ReactNode {
  const { keys = false, reason = null } = props;
  return (
    <div className="rumo-gate-actions">
      <div className="rumo-gate-buttons">
        {keys ? (
          <kbd className="rumo-gate-keys" aria-hidden="true">
            {submitKeys().join('')}
          </kbd>
        ) : null}
        {props.children}
      </div>
      {reason === null ? null : (
        <p className="rumo-gate-reason" id={props.reasonId}>
          {reason}
        </p>
      )}
    </div>
  );
}

export function GateLink(props: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="rumo-gate-buttons">
      <button type="button" className="rumo-gate-link" onClick={props.onClick}>
        {props.children}
      </button>
    </div>
  );
}

export function GateSignOut(): ReactNode {
  const { signedInTo } = useAccount();
  const { busy, failure, signOut } = useSignOut();
  if (signedInTo === null) return null;
  return (
    <div className="rumo-gate-foot">
      <Button
        variant="subtle"
        color="var(--rumo-text)"
        size="xs"
        loading={busy}
        leftSection={<SignOut size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />}
        onClick={signOut}
      >
        Sign out
      </Button>
      <FormFailure reason={failure?.sentence ?? null} />
    </div>
  );
}
