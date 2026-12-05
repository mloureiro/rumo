import { Button, Modal } from '@mantine/core';
import type { ReactNode } from 'react';

import { usePhone } from '../../components/index.js';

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
      classNames={phone ? { inner: 'rumo-task-sheet-inner', content: 'rumo-task-sheet' } : {}}
    >
      <p className="rumo-task-confirm">{props.children}</p>
      <div className="rumo-task-confirm-actions">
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
