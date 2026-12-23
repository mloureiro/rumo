import { Popover, Tooltip } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { BOTTOM_BAR_HEIGHT } from '../components/bottom-bar.js';
import { IconChoices } from '../components/IconChoices.js';
import { IconGlyph } from '../components/IconGlyph.js';
import { iconLabel } from '../components/icon-label.js';
import { useCompactShell } from '../components/layout-tier.js';
import { Smiley } from '../components/icons.js';

const PAGE_MIN_HEIGHT = 280;

function maxHeight(availableHeight: number, inDialog: boolean, compact: boolean): string {
  if (inDialog) return `${availableHeight}px`;
  if (compact) {
    return `max(${PAGE_MIN_HEIGHT}px, calc(${availableHeight}px - ${BOTTOM_BAR_HEIGHT} - env(safe-area-inset-bottom)))`;
  }
  return `${Math.max(PAGE_MIN_HEIGHT, availableHeight)}px`;
}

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
          padding: 8,
          apply({ availableHeight, elements }) {
            const inDialog =
              elements.reference instanceof Element &&
              elements.reference.closest('[role="dialog"]') !== null;
            Object.assign(elements.floating.style, {
              maxHeight: maxHeight(availableHeight, inDialog, compact),
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden auto',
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
        className="rumo-icon-picker"
        pb={0}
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
