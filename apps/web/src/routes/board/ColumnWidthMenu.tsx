import { ActionIcon, Menu } from '@mantine/core';
import type { Icon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import {
  ArrowsInLineHorizontal,
  ArrowsOutLineHorizontal,
  Check,
  DotsThree,
  EyeSlash,
} from '../../components/icons.js';
import './board.css';
import type { ColumnState, WidthKey } from './column-state.js';

const TITLES: Readonly<Record<WidthKey, string>> = {
  todo: 'Todo column width',
  running: 'Running and Waiting width',
  needsMe: 'Needs me column width',
  done: 'Done column width',
};

const CHOICES: readonly {
  readonly state: ColumnState;
  readonly label: string;
  readonly icon: Icon;
}[] = [
  { state: 'full', label: 'Full', icon: ArrowsOutLineHorizontal },
  { state: 'slice', label: 'Slice, opens on hover', icon: ArrowsInLineHorizontal },
  { state: 'rail', label: 'Hidden', icon: EyeSlash },
];

const isColumnState = (value: string): value is ColumnState =>
  CHOICES.some((choice) => choice.state === value);

export function ColumnWidthMenu(props: {
  readonly column: WidthKey;
  readonly current: ColumnState;
  readonly onChange: (next: ColumnState) => void;
  readonly onOpenChange: (open: boolean) => void;
}): ReactNode {
  const { column, current } = props;
  const title = TITLES[column];
  return (
    <Menu position="bottom-end" width={280} onChange={props.onOpenChange}>
      <Menu.Target>
        <ActionIcon
          variant="subtle"
          color="var(--rumo-text-muted)"
          size={28}
          className="rumo-col-control"
          aria-label={title}
        >
          <DotsThree size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown className="rumo-width-menu">
        <Menu.Label>{title}</Menu.Label>
        <Menu.RadioGroup
          value={current}
          onChange={(value) => {
            if (isColumnState(value)) props.onChange(value);
          }}
        >
          {CHOICES.map(({ state, label, icon: Glyph }) => (
            <Menu.RadioItem
              key={state}
              value={state}
              closeMenuOnClick
              className="rumo-width-item"
              checkIcon={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            >
              <span className="rumo-width-choice">
                <Glyph size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                {label}
              </span>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
        <Menu.Divider />
        <p className="rumo-width-foot">
          {column === 'running' ? 'Waiting follows Running. ' : ''}Remembered on this device.
        </p>
      </Menu.Dropdown>
    </Menu>
  );
}
