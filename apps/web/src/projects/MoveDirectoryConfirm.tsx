import { Button, Modal } from '@mantine/core';
import { useId, type ReactNode } from 'react';

import { DialogBody, DialogFoot, useDialogFrame } from '../components/DialogFrame.js';
import { ArrowRight } from '../components/icons.js';
import { SilentReason } from '../components/SilentReason.js';
import { useSilentReason } from '../components/use-silent-reason.js';

const ICON = 'var(--rumo-icon-md)';
const WIDTH = 480;

export function MoveDirectoryConfirm(props: {
  readonly opened: boolean;
  readonly path: string;
  readonly projectLabel: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactNode {
  const frame = useDialogFrame(WIDTH);
  const silent = useSilentReason('Move with them');
  const silentId = useId();
  return (
    <Modal
      opened={props.opened}
      onClose={props.onCancel}
      title={`Move ${props.path} to ${props.projectLabel}?`}
      {...frame}
    >
      <DialogBody>
        <p>Tasks and schedules that use this folder move with it.</p>
      </DialogBody>
      <DialogFoot notes={<SilentReason id={silentId} reason={silent} />}>
        <Button variant="subtle" color="var(--rumo-text)" data-autofocus onClick={props.onCancel}>
          Cancel
        </Button>
        <Button
          variant="default"
          color="var(--rumo-accent-text)"
          leftSection={<ArrowRight size={ICON} weight="bold" aria-hidden="true" />}
          disabled={silent !== null}
          aria-describedby={silent === null ? undefined : silentId}
          onClick={props.onConfirm}
        >
          Move with them
        </Button>
      </DialogFoot>
    </Modal>
  );
}
