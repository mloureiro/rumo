import { Button, Modal, Stack, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { Trash } from '../../components/icons.js';
import { FormFailure, failureReason } from '../../components/index.js';
import type { ScheduleView } from './schedule-model.js';

export function DeleteScheduleDialog(props: {
  readonly view: ScheduleView | null;
  readonly onClose: () => void;
  readonly onDelete: (view: ScheduleView) => Promise<unknown>;
}): ReactNode {
  const { view, onClose, onDelete } = props;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const close = (): void => {
    setFailure(null);
    onClose();
  };
  const confirm = (): void => {
    if (view === null) return;
    setBusy(true);
    setFailure(null);
    onDelete(view)
      .then(close, (error: unknown) => setFailure(failureReason(error)))
      .finally(() => setBusy(false));
  };
  return (
    <Modal
      opened={view !== null}
      onClose={close}
      title="Delete schedule"
      centered
      classNames={{ content: 'rumo-auto-dialog', title: 'rumo-auto-dialog-title' }}
    >
      <Stack>
        <Text>{view?.title} will stop creating tasks. Tasks it already created stay.</Text>
        <div className="rumo-failure-foot">
          <FormFailure reason={failure} />
          <Button variant="subtle" color="var(--rumo-text)" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="subtle"
            color="var(--rumo-danger)"
            loading={busy}
            leftSection={<Trash size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={confirm}
          >
            Delete
          </Button>
        </div>
      </Stack>
    </Modal>
  );
}
