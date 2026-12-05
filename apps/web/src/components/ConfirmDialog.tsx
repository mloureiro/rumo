import { Button, Modal } from '@mantine/core';
import type { ReactNode } from 'react';

import { usePhone } from './layout-tier.js';
import './confirm-and-pills.css';

export function ConfirmDialog(props: {
  readonly opened: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly confirmLabel: string;
  readonly confirmIcon: ReactNode;
  readonly onConfirm: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const phone = usePhone();
  return (
    <Modal
      opened={props.opened}
      onClose={props.onClose}
      title={props.title}
      centered={!phone}
      classNames={phone ? { inner: 'rumo-confirm-sheet-inner', content: 'rumo-confirm-sheet' } : {}}
    >
      <p className="rumo-confirm">{props.children}</p>
      <div className="rumo-confirm-actions">
        <Button variant="subtle" color="var(--rumo-text)" data-autofocus onClick={props.onClose}>
          Cancel
        </Button>
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
          leftSection={props.confirmIcon}
          onClick={props.onConfirm}
        >
          {props.confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
