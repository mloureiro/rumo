import { Button, Modal, type ModalProps } from '@mantine/core';
import type { ReactNode } from 'react';

import { WarningCircle } from './icons.js';
import { usePhone } from './layout-tier.js';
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
  readonly children: ReactNode;
}): ReactNode {
  const sheet = useConfirmSheet();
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
      <div className="rumo-confirm-actions">
        <Button variant="subtle" color="var(--rumo-text)" data-autofocus onClick={props.onClose}>
          Cancel
        </Button>
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
          loading={props.busy === true}
          leftSection={props.confirmIcon}
          onClick={props.onConfirm}
        >
          {props.confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
