import { Button, Group, Modal, Stack, TextInput } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { iconLabel } from '../components/icon-label.js';
import { FolderSimple } from '../components/icons.js';
import { failureSentence, useFailure } from '../components/index.js';
import { usePhone } from '../components/layout-tier.js';
import { IconPicker } from '../new-task/IconPicker.js';
import '../new-task/new-task.css';
import { useRecentIcons } from '../pages/index.js';

function CreateForm(props: {
  readonly create: (name: string, icon: string | null) => Promise<void>;
  readonly onClose: () => void;
}): ReactNode {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const recentIcons = useRecentIcons();
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const ready = name.trim() !== '' && !busy;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        setBusy(true);
        clear();
        void props
          .create(name.trim(), icon === '' ? null : icon)
          .then(props.onClose)
          .catch((error: unknown) => {
            report(failureSentence('The project could not be created.', error));
            setBusy(false);
          });
      }}
    >
      <Stack>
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
            onChange={(event) => setName(event.currentTarget.value)}
            data-autofocus
          />
        </div>
        <Group justify="flex-end">
          <Button type="submit" disabled={!ready}>
            Create project
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function NewProjectDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly create: (name: string, icon: string | null) => Promise<void>;
}): ReactNode {
  const phone = usePhone();
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="New project" centered={!phone}>
      <CreateForm create={props.create} onClose={props.onClose} />
    </Modal>
  );
}
