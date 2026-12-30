import { Button, Modal } from '@mantine/core';
import { useId, useRef, type ReactNode } from 'react';

import { DialogBody, DialogFoot, useDialogFrame } from './DialogFrame.js';
import { Notice } from './Notice.js';
import { SilentReason } from './SilentReason.js';
import { useRestoreFocus } from './use-restore-focus.js';
import './confirm-and-pills.css';

const CONFIRM_WIDTH = 480;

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
  const frame = useDialogFrame(CONFIRM_WIDTH);
  const confirm = useRef<HTMLButtonElement>(null);
  const busy = props.busy === true;
  const blocked = props.blocked ?? null;
  const blockedId = useId();
  useRestoreFocus(confirm, busy || blocked !== null);
  return (
    <Modal opened={props.opened} onClose={props.onClose} title={props.title} {...frame}>
      <DialogBody>
        <p>{props.children}</p>
        {props.note}
      </DialogBody>
      <DialogFoot
        notes={
          <>
            {props.error === undefined ? null : <Notice tone="danger">{props.error}</Notice>}
            <SilentReason id={blockedId} reason={blocked} />
          </>
        }
      >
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
      </DialogFoot>
    </Modal>
  );
}
