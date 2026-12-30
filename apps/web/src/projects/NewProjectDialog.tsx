import { Button, Modal, TextInput } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import { DialogBody, DialogFoot, useDialogFrame } from '../components/DialogFrame.js';
import { iconLabel } from '../components/icon-label.js';
import { FolderSimple } from '../components/icons.js';
import {
  Notice,
  SilentReason,
  useCreateId,
  useFailure,
  useSilentReason,
} from '../components/index.js';
import { IconPicker } from '../new-task/IconPicker.js';
import '../new-task/new-task.css';
import { useRecentIcons } from '../pages/index.js';

const WIDTH = 520;

function CreateForm(props: {
  readonly create: (id: string, name: string, icon: string | null) => Promise<void>;
  readonly onClose: () => void;
}): ReactNode {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const recentIcons = useRecentIcons();
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const silent = useSilentReason('Create project');
  const silentId = useId();
  const created = useCreateId('project', 'The project could not be created.');
  const ready = name.trim() !== '' && !busy && silent === null;
  return (
    <form
      className="rumo-dialog-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        setBusy(true);
        clear();
        void props
          .create(created.id, name.trim(), icon === '' ? null : icon)
          .then(props.onClose)
          .catch((error: unknown) => {
            report(created.failureOf(error));
            setBusy(false);
          });
      }}
    >
      <DialogBody>
        <div className="rumo-new-task-title">
          <IconPicker
            value={icon}
            label={
              icon === '' ? 'Add a project icon' : `Project icon: ${iconLabel(icon)}. Change icon`
            }
            recent={recentIcons.icons}
            empty={<FolderSimple size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />}
            onChange={(next) => {
              setIcon(next);
              recentIcons.record(next);
            }}
          />
          <TextInput
            label="Name"
            value={name}
            error={failure?.sentence ?? null}
            onChange={(event) => {
              setName(event.currentTarget.value);
              clear();
            }}
            data-autofocus
          />
        </div>
        <Notice tone="info">
          Add a directory next: tasks of a project run only in its folders.
        </Notice>
      </DialogBody>
      <DialogFoot notes={<SilentReason id={silentId} reason={silent} />}>
        <Button variant="subtle" color="var(--rumo-text)" onClick={props.onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!ready}
          aria-describedby={silent === null ? undefined : silentId}
        >
          Create project
        </Button>
      </DialogFoot>
    </form>
  );
}

export function NewProjectDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly create: (id: string, name: string, icon: string | null) => Promise<void>;
}): ReactNode {
  const frame = useDialogFrame(WIDTH);
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="New project" {...frame}>
      <CreateForm create={props.create} onClose={props.onClose} />
    </Modal>
  );
}
