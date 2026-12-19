import { Popover, Tooltip } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { IconChoices } from '../components/IconChoices.js';
import { IconGlyph } from '../components/IconGlyph.js';
import { iconLabel } from '../components/icon-label.js';
import { Smiley } from '../components/icons.js';

function triggerLabel(value: string, name: string | undefined): string {
  if (name !== undefined) {
    return value === '' ? `Add an icon to ${name}` : `Change icon for ${name}`;
  }
  return value === '' ? 'Add a task icon' : `Task icon: ${iconLabel(value)}. Change icon`;
}

export function IconPicker(props: {
  readonly value: string;
  readonly onChange: (icon: string) => void;
  readonly recent?: readonly string[];
  readonly name?: string;
  readonly label?: string;
  readonly empty?: ReactNode;
}): ReactNode {
  const [opened, setOpened] = useState(false);
  const empty = props.empty ?? (
    <Smiley size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
  );
  const choose = (icon: string): void => {
    props.onChange(icon);
    setOpened(false);
  };
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      withinPortal={false}
      position="bottom-start"
      middlewares={{
        flip: false,
        shift: true,
        size: {
          apply({ availableHeight, elements }) {
            Object.assign(elements.floating.style, {
              maxHeight: `${Math.max(240, availableHeight)}px`,
              overflowY: 'auto',
            });
          },
        },
      }}
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Tooltip label="Change icon" disabled={props.name === undefined || opened}>
          <button
            type="button"
            className="rumo-new-task-icon"
            aria-label={props.label ?? triggerLabel(props.value, props.name)}
            aria-haspopup="dialog"
            aria-expanded={opened}
            data-empty={props.value === '' ? '' : undefined}
            onClick={() => setOpened((current) => !current)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpened(false);
            }}
          >
            {props.value === '' ? empty : <IconGlyph value={props.value} fallback={empty} />}
          </button>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown>
        <IconChoices value={props.value} recent={props.recent} onChoose={choose} />
      </Popover.Dropdown>
    </Popover>
  );
}
