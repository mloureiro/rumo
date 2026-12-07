import { Button, Group, Modal, Stack, TextInput } from '@mantine/core';
import { useState, type ReactNode } from 'react';

function CreateForm(props: {
  readonly create: (name: string, icon: string | null) => Promise<void>;
  readonly onClose: () => void;
}): ReactNode {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = name.trim() !== '' && !busy;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        setBusy(true);
        setError(null);
        void props
          .create(name.trim(), icon.trim() === '' ? null : icon.trim())
          .then(props.onClose)
          .catch((failure: unknown) => {
            setError(
              failure instanceof Error && failure.message !== ''
                ? failure.message
                : 'The project could not be created.',
            );
            setBusy(false);
          });
      }}
    >
      <Stack>
        <TextInput
          label="Name"
          value={name}
          error={error}
          onChange={(event) => setName(event.currentTarget.value)}
          data-autofocus
        />
        <TextInput
          label="Icon"
          value={icon}
          onChange={(event) => setIcon(event.currentTarget.value)}
        />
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
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="New project" centered>
      <CreateForm create={props.create} onClose={props.onClose} />
    </Modal>
  );
}
