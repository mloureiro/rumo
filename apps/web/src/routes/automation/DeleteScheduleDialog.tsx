import { Button, Modal, Stack, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { Trash } from '../../components/icons.js';
import {
  FormFailure,
  failureSentence,
  useFailure,
  type OwnReasons,
} from '../../components/index.js';
import { useConfirmSheet } from '../../components/ConfirmDialog.js';
import type { ScheduleView } from './schedule-model.js';

const WHEN_FOLLOWED: OwnReasons = {
  conflict: 'Other schedules run after this one: delete those first.',
};

export function DeleteScheduleDialog(props: {
  readonly view: ScheduleView | null;
  readonly followed: boolean;
  readonly onClose: () => void;
  readonly onDelete: (view: ScheduleView) => Promise<unknown>;
}): ReactNode {
  const { view, followed, onClose, onDelete } = props;
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const sheet = useConfirmSheet();
  const phoneSheet = sheet.centered === false;
  const close = (): void => {
    clear();
    onClose();
  };
  const confirm = (): void => {
    if (view === null || busy) return;
    setBusy(true);
    clear();
    onDelete(view)
      .then(close, (error: unknown) =>
        report(
          failureSentence(
            'The schedule could not be deleted.',
            error,
            followed ? WHEN_FOLLOWED : undefined,
          ),
        ),
      )
      .finally(() => setBusy(false));
  };
  return (
    <Modal
      opened={view !== null}
      onClose={close}
      title="Delete schedule"
      centered={!phoneSheet}
      classNames={{
        ...sheet.classNames,
        content: phoneSheet ? 'rumo-auto-dialog rumo-confirm-sheet' : 'rumo-auto-dialog',
        title: 'rumo-auto-dialog-title',
      }}
    >
      <Stack>
        <Text>{view?.title} will stop creating tasks. Tasks it already created stay.</Text>
        <div className="rumo-failure-foot">
          <FormFailure reason={failure?.sentence ?? null} />
          <div className="rumo-failure-actions">
            <Button variant="subtle" color="var(--rumo-text)" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="subtle"
              color="var(--rumo-danger)"
              aria-disabled={busy || undefined}
              leftSection={<Trash size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
              onClick={confirm}
            >
              Delete
            </Button>
          </div>
        </div>
      </Stack>
    </Modal>
  );
}
