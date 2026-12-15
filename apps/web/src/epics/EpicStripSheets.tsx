import { Button, Modal, SimpleGrid, UnstyledButton } from '@mantine/core';
import type { ReactNode } from 'react';

import { ICONS, iconLabel } from '../components/icon-label.js';
import { EpicNameField } from './EpicNameField.js';
import './epic-strip.css';
import '../new-task/new-task.css';
import type { EpicEntry } from './fetch-epics.js';

export function IconSheet(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly onPick: (icon: string | null) => void;
}): ReactNode {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Change icon" returnFocus={false}>
      <SimpleGrid cols={6} spacing={4}>
        {ICONS.map((icon) => (
          <UnstyledButton
            key={icon}
            className="rumo-icon-tile"
            aria-label={iconLabel(icon)}
            onClick={() => props.onPick(icon)}
            fz="xl"
            ta="center"
            p={4}
          >
            {icon}
          </UnstyledButton>
        ))}
      </SimpleGrid>
      <div className="rumo-epic-sheet-actions">
        <Button variant="subtle" onClick={() => props.onPick(null)}>
          No icon
        </Button>
      </div>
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
    <Modal opened={props.opened} onClose={props.onClose} title="Rename epic" returnFocus={false}>
      {props.opened ? (
        <EpicNameField
          name={props.epic.label}
          commitOnBlur={false}
          onCommit={props.onCommit}
          onCancel={props.onClose}
        />
      ) : null}
      {props.failure === null ? null : (
        <p className="rumo-epic-error" role="alert">
          {props.failure}
        </p>
      )}
    </Modal>
  );
}
