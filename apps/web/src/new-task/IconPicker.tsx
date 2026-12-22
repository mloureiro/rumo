import { Popover, Tooltip } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { BOTTOM_BAR_HEIGHT } from '../components/bottom-bar.js';
import { IconChoices } from '../components/IconChoices.js';
import { IconGlyph } from '../components/IconGlyph.js';
import { iconLabel } from '../components/icon-label.js';
import { useCompactShell } from '../components/layout-tier.js';
import { Smiley } from '../components/icons.js';

const BOTTOM_BAR_PX = Number.parseInt(BOTTOM_BAR_HEIGHT, 10) + 8;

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
  const compact = useCompactShell();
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
              maxHeight: `${Math.max(280, availableHeight - (compact ? BOTTOM_BAR_PX : 0))}px`,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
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
            onClick={(event) => {
              // WebKit does not focus a clicked button, and the popover returns focus to what had it.
              event.currentTarget.focus();
              setOpened((current) => !current);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpened(false);
            }}
          >
            {props.value === '' ? empty : <IconGlyph value={props.value} fallback={empty} />}
          </button>
        </Tooltip>
      </Popover.Target>
      {/* Mantine's modal ignores Escape from a target carrying this attribute, so Escape closes only the picker. */}
      <Popover.Dropdown
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLElement) {
            event.target.setAttribute('data-mantine-stop-propagation', 'true');
          }
        }}
      >
        <IconChoices value={props.value} recent={props.recent} onChoose={choose} />
      </Popover.Dropdown>
    </Popover>
  );
}
