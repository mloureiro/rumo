import { ActionIcon, Button } from '@mantine/core';
import type { ReactNode, RefObject } from 'react';

import type { Icon } from '@phosphor-icons/react';
import { Archive, ArrowUUpLeft, PencilSimple, Trash } from '../components/icons.js';

function LineAction(props: {
  readonly label: string;
  readonly glyph: Icon;
  readonly phone: boolean;
  readonly variant?: 'default' | 'subtle';
  readonly color?: string;
  readonly loading?: boolean;
  readonly buttonRef?: RefObject<HTMLButtonElement | null>;
  readonly onClick: () => void;
}): ReactNode {
  const { label, glyph: Glyph, phone, variant = 'subtle', color, loading = false } = props;
  const icon = <Glyph size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;
  const shared = {
    ref: props.buttonRef,
    variant,
    loading,
    onClick: props.onClick,
    ...(color === undefined ? {} : { color }),
  };
  return phone ? (
    <ActionIcon {...shared} className="rumo-epic-action" aria-label={label}>
      {icon}
    </ActionIcon>
  ) : (
    <Button {...shared} size="compact-sm" className="rumo-epic-action" leftSection={icon}>
      {label}
    </Button>
  );
}

export function EpicLineActions(props: {
  readonly closed: boolean;
  readonly phone: boolean;
  readonly toggling: boolean;
  readonly renameRef: RefObject<HTMLButtonElement | null>;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  readonly onRename: () => void;
  readonly onDelete: () => void;
  readonly onToggle: () => void;
}): ReactNode {
  const { phone, closed } = props;
  return (
    <div className="rumo-epic-actions" role="group" aria-label="Epic actions">
      <LineAction
        label="Rename"
        glyph={PencilSimple}
        phone={phone}
        color="var(--rumo-text)"
        buttonRef={props.renameRef}
        onClick={props.onRename}
      />
      <LineAction
        label="Delete"
        glyph={Trash}
        phone={phone}
        color="var(--rumo-danger)"
        onClick={props.onDelete}
      />
      <LineAction
        label={closed ? 'Reopen' : 'Close epic'}
        glyph={closed ? ArrowUUpLeft : Archive}
        phone={phone}
        variant="default"
        loading={props.toggling}
        buttonRef={props.toggleRef}
        onClick={props.onToggle}
      />
    </div>
  );
}
