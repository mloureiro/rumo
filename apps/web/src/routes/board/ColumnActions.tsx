import { ActionIcon } from '@mantine/core';
import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import {
  ArrowsInLineHorizontal,
  ArrowsOutLineHorizontal,
  CaretLineLeft,
} from '../../components/icons.js';
import './board.css';
import type { ColumnState, WidthKey } from './column-state.js';

export const COLUMN_NAMES: Readonly<Record<WidthKey, string>> = {
  backlog: 'Backlog',
  todo: 'Todo',
  running: 'Running',
  needsMe: 'Needs me',
  done: 'Done',
  closed: 'Closed',
};

function HeadButton(props: {
  readonly label: string;
  readonly icon: Icon;
  readonly onClick: () => void;
}): ReactNode {
  const Glyph = props.icon;
  return (
    <ActionIcon
      variant="subtle"
      color="var(--rumo-text-muted)"
      size={26}
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
    >
      <Glyph size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
    </ActionIcon>
  );
}

export function ColumnActions(props: {
  readonly column: WidthKey;
  readonly state: ColumnState;
  readonly onChange: (next: ColumnState) => void;
}): ReactNode {
  const name = COLUMN_NAMES[props.column];
  const full = props.state === 'full';
  return (
    <span className="rumo-col-actions">
      <HeadButton
        label={full ? `Narrow ${name}` : `Full width ${name}`}
        icon={full ? ArrowsInLineHorizontal : ArrowsOutLineHorizontal}
        onClick={() => props.onChange(full ? 'slice' : 'full')}
      />
      <HeadButton
        label={`Collapse ${name}`}
        icon={CaretLineLeft}
        onClick={() => props.onChange('rail')}
      />
    </span>
  );
}
