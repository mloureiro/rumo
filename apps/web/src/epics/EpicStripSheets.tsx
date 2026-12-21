import { Modal } from '@mantine/core';
import type { ReactNode } from 'react';

import { FormFailure } from '../components/FormFailure.js';
import { IconChoices } from '../components/IconChoices.js';
import { EpicNameField } from './EpicNameField.js';
import './epic-strip.css';
import '../new-task/new-task.css';
import type { EpicEntry } from './fetch-epics.js';

export function IconSheet(props: {
  readonly opened: boolean;
  readonly value: string;
  readonly recent: readonly string[];
  readonly onClose: () => void;
  readonly onPick: (icon: string | null) => void;
}): ReactNode {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Change icon" returnFocus={false}>
      <IconChoices
        value={props.value}
        recent={props.recent}
        onChoose={(icon) => props.onPick(icon === '' ? null : icon)}
      />
    </Modal>
  );
}

export function RenameSheet(props: {
  readonly opened: boolean;
  readonly epic: EpicEntry;
  readonly failure: string | null;
  readonly onClose: () => void;
  readonly onCommit: (name: string, byKey: boolean) => Promise<boolean>;
}): ReactNode {
  return (
    <Modal
      opened={props.opened}
      onClose={props.onClose}
      title="Rename epic"
      returnFocus={false}
      classNames={{ body: 'rumo-epic-sheet' }}
    >
      {props.opened ? (
        <EpicNameField
          name={props.epic.label}
          commitOnBlur={false}
          onCommit={props.onCommit}
          onCancel={props.onClose}
        />
      ) : null}
      <FormFailure reason={props.failure} />
    </Modal>
  );
}
