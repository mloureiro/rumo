import { Button, Modal, type ModalProps } from '@mantine/core';
import { useEffect, useId, useRef, type ReactNode } from 'react';

import { WarningCircle } from './icons.js';
import { usePhone } from './layout-tier.js';
import { SilentReason } from './SilentReason.js';
import './confirm-and-pills.css';

export function useConfirmSheet(): Pick<ModalProps, 'centered' | 'classNames'> {
  const phone = usePhone();
  return {
    centered: !phone,
    classNames: phone ? { inner: 'rumo-confirm-sheet-inner', content: 'rumo-confirm-sheet' } : {},
  };
}

export function ConfirmDialog(props: {
  readonly opened: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly confirmLabel: string;
  readonly confirmIcon: ReactNode;
  readonly onConfirm: () => void;
  readonly note?: ReactNode;
  readonly error?: ReactNode;
  readonly busy?: boolean;
  readonly blocked?: string | null;
  readonly children: ReactNode;
}): ReactNode {
  const sheet = useConfirmSheet();
  const confirm = useRef<HTMLButtonElement>(null);
  const wasHeld = useRef(false);
  const busy = props.busy === true;
  const blocked = props.blocked ?? null;
  const blockedId = useId();
  const held = busy || blocked !== null;
  // Chromium drops the focus of a button that turns disabled and does not give it back.
  useEffect(() => {
    const returned = wasHeld.current && !held;
    wasHeld.current = held;
    if (returned && document.activeElement === document.body) confirm.current?.focus();
  }, [held]);
  return (
    <Modal opened={props.opened} onClose={props.onClose} title={props.title} {...sheet}>
      <p className="rumo-confirm">{props.children}</p>
      {props.note === undefined ? null : <div className="rumo-confirm-note">{props.note}</div>}
      {props.error === undefined ? null : (
        <p className="rumo-confirm-error" role="alert">
          <WarningCircle size="var(--rumo-icon-md)" weight="fill" aria-hidden="true" />
          {props.error}
        </p>
      )}
      <SilentReason id={blockedId} reason={blocked} />
      <div className="rumo-confirm-actions">
        <Button variant="subtle" color="var(--rumo-text)" data-autofocus onClick={props.onClose}>
          Cancel
        </Button>
        <Button
          ref={confirm}
          variant="subtle"
          color="var(--rumo-danger)"
          loading={busy}
          disabled={blocked !== null}
          aria-describedby={blocked === null ? undefined : blockedId}
          leftSection={props.confirmIcon}
          onClick={props.onConfirm}
        >
          {props.confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
