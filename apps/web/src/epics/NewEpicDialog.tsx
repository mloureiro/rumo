import { Button, Modal, Text, TextInput } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import { DialogBody, DialogFoot, useDialogFrame } from '../components/DialogFrame.js';
import { iconLabel } from '../components/icon-label.js';
import { Stack as EpicIcon } from '../components/icons.js';
import { SilentReason, useCreateId, useFailure, useSilentReason } from '../components/index.js';
import { IconPicker } from '../new-task/IconPicker.js';
import '../new-task/new-task.css';
import { useRecentIcons } from '../pages/index.js';

const WIDTH = 480;

interface Props {
  readonly create: (id: string, name: string, icon: string | null) => Promise<void>;
  readonly onClose: () => void;
  readonly note?: string;
}

function CreateForm({ create, onClose, note }: Props): ReactNode {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const recentIcons = useRecentIcons();
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const silent = useSilentReason('Create epic');
  const silentId = useId();
  const created = useCreateId('epic', 'The epic could not be created.');
  const ready = name.trim() !== '' && !busy && silent === null;
  return (
    <form
      className="rumo-dialog-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        setBusy(true);
        clear();
        void create(created.id, name.trim(), icon === '' ? null : icon)
          .then(onClose)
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
            label={icon === '' ? 'Add an epic icon' : `Epic icon: ${iconLabel(icon)}. Change icon`}
            recent={recentIcons.icons}
            empty={<EpicIcon size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />}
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
        {note === undefined ? null : (
          <Text size="sm" c="dimmed">
            {note}
          </Text>
        )}
      </DialogBody>
      <DialogFoot notes={<SilentReason id={silentId} reason={silent} />}>
        <Button variant="subtle" color="var(--rumo-text)" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!ready}
          aria-describedby={silent === null ? undefined : silentId}
        >
          Create epic
        </Button>
      </DialogFoot>
    </form>
  );
}

export function NewEpicDialog(
  props: Props & { readonly opened: boolean; readonly project?: string | undefined },
): ReactNode {
  const { opened, project, ...form } = props;
  const frame = useDialogFrame(WIDTH);
  return (
    <Modal
      opened={opened}
      onClose={form.onClose}
      title={project === undefined ? 'New epic' : `New epic in ${project}`}
      {...frame}
    >
      <CreateForm {...form} />
    </Modal>
  );
}
