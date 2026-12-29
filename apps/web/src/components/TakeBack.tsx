import { Button, type ButtonProps } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { ConfirmDialog } from './ConfirmDialog.js';
import { ArrowUDownLeft } from './icons.js';
import { useSilentReason } from './use-silent-reason.js';

const icon = <ArrowUDownLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;

export function TakeBackDialog(props: {
  readonly opened: boolean;
  readonly machine: string | null;
  readonly serverId?: string | undefined;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): ReactNode {
  const blocked = useSilentReason('Take back', props.serverId);
  return (
    <ConfirmDialog
      opened={props.opened}
      title="Take the task back?"
      onClose={props.onClose}
      confirmLabel="Take back"
      confirmIcon={icon}
      onConfirm={props.onConfirm}
      blocked={blocked}
    >
      The agent has been quiet for a while, so {props.machine ?? 'its worker'} may be off. The task
      moves to Needs me. If the worker is still alive, its result is dropped.
    </ConfirmDialog>
  );
}

export function TakeBack(props: {
  readonly machine: string | null;
  readonly serverId?: string | undefined;
  readonly onConfirm: () => void;
  readonly size?: ButtonProps['size'];
  readonly disabled?: boolean;
}): ReactNode {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button
        variant="subtle"
        color="var(--rumo-danger)"
        {...(props.size === undefined ? {} : { size: props.size })}
        leftSection={icon}
        data-action="take-back"
        disabled={props.disabled === true}
        onClick={() => setAsking(true)}
      >
        Take back
      </Button>
      <TakeBackDialog
        opened={asking}
        machine={props.machine}
        serverId={props.serverId}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          props.onConfirm();
        }}
      />
    </>
  );
}
