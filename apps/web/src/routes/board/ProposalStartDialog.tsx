import { Button, Group, Modal, Stack, Textarea } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { Play } from '../../components/icons.js';
import { useDraft } from '../../drafts/index.js';

export interface ProposalStart {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

function StartForm(props: {
  readonly id: string;
  readonly initial: string;
  readonly onClose: () => void;
  readonly onStart: (text: string) => void;
}): ReactNode {
  const [draft, setDraft] = useDraft(`proposal:${props.id}`, props.initial);
  const [text, setText] = useState(draft === '' ? props.initial : draft);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setDraft('');
        props.onStart(text);
      }}
    >
      <Stack>
        <Textarea
          label="Prompt"
          autosize
          minRows={5}
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value);
            setDraft(event.currentTarget.value === props.initial ? '' : event.currentTarget.value);
          }}
          data-autofocus
        />
        <Group justify="flex-end">
          <Button variant="subtle" color="var(--rumo-text)" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={text.trim() === ''}
            leftSection={<Play size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          >
            Start
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function ProposalStartDialog(props: {
  readonly proposal: ProposalStart | null;
  readonly onClose: () => void;
  readonly onStart: (text: string) => void;
}): ReactNode {
  const { proposal } = props;
  return (
    <Modal
      opened={proposal !== null}
      onClose={props.onClose}
      title={proposal === null ? '' : `Start proposal: ${proposal.title}`}
      size="lg"
      centered
    >
      {proposal === null ? null : (
        <StartForm
          id={proposal.id}
          initial={proposal.text}
          onClose={props.onClose}
          onStart={props.onStart}
        />
      )}
    </Modal>
  );
}
