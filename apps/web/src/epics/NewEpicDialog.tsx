import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import { iconLabel } from '../components/icon-label.js';
import { Stack as EpicIcon } from '../components/icons.js';
import { failureSentence, SilentReason, useFailure, useSilentReason } from '../components/index.js';
import { usePhone } from '../components/layout-tier.js';
import { IconPicker } from '../new-task/IconPicker.js';
import '../new-task/new-task.css';
import { useRecentIcons } from '../pages/index.js';

interface Props {
  readonly create: (name: string, icon: string | null) => Promise<void>;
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
  const ready = name.trim() !== '' && !busy && silent === null;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        setBusy(true);
        clear();
        void create(name.trim(), icon === '' ? null : icon)
          .then(onClose)
          .catch((error: unknown) => {
            report(failureSentence('The epic could not be created.', error));
            setBusy(false);
          });
      }}
    >
      <Stack>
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
            onChange={(event) => setName(event.currentTarget.value)}
            data-autofocus
          />
        </div>
        {note === undefined ? null : (
          <Text size="sm" c="dimmed">
            {note}
          </Text>
        )}
        <SilentReason id={silentId} reason={silent} />
        <Group justify="flex-end">
          <Button
            type="submit"
            disabled={!ready}
            aria-describedby={silent === null ? undefined : silentId}
          >
            Create epic
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function NewEpicDialog(props: Props & { readonly opened: boolean }): ReactNode {
  const { opened, ...form } = props;
  const phone = usePhone();
  return (
    <Modal opened={opened} onClose={form.onClose} title="New epic" centered={!phone}>
      <CreateForm {...form} />
    </Modal>
  );
}
