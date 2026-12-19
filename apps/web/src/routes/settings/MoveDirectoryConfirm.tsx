import { Button, Modal } from '@mantine/core';
import type { ReactNode } from 'react';

import { useConfirmSheet } from '../../components/ConfirmDialog.js';
import { ArrowRight } from '../../components/icons.js';

const ICON = 'var(--rumo-icon-md)';

export function MoveDirectoryConfirm(props: {
  readonly opened: boolean;
  readonly path: string;
  readonly projectLabel: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactNode {
  const sheet = useConfirmSheet();
  return (
    <Modal
      opened={props.opened}
      onClose={props.onCancel}
      title={`Move ${props.path} to ${props.projectLabel}?`}
      {...sheet}
    >
      <p className="rumo-confirm">Tasks and schedules that use this folder move with it.</p>
      <div className="rumo-confirm-actions">
        <Button variant="subtle" color="var(--rumo-text)" data-autofocus onClick={props.onCancel}>
          Cancel
        </Button>
        <Button
          variant="default"
          color="var(--rumo-accent-text)"
          leftSection={<ArrowRight size={ICON} weight="bold" aria-hidden="true" />}
          onClick={props.onConfirm}
        >
          Move with them
        </Button>
      </div>
    </Modal>
  );
}
