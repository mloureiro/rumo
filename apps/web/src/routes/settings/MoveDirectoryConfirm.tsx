import { Button, Modal } from '@mantine/core';
import type { ReactNode } from 'react';

import { ArrowRight } from '../../components/icons.js';

const ICON = 'var(--rumo-icon-md)';

export function MoveDirectoryConfirm(props: {
  readonly opened: boolean;
  readonly path: string;
  readonly projectLabel: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactNode {
  return (
    <Modal
      opened={props.opened}
      onClose={props.onCancel}
      title={`Move ${props.path} to ${props.projectLabel}?`}
      centered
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
