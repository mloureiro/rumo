import { ActionIcon, Button, Menu } from '@mantine/core';
import type { ReactNode, RefObject } from 'react';

import {
  Archive,
  ArrowUUpLeft,
  DotsThree,
  PencilSimple,
  Smiley,
  Trash,
} from '../components/icons.js';
import { DANGER_MENU_ITEM } from '../components/danger-menu-item.js';
import './epic-strip.css';
import type { EpicEntry } from './fetch-epics.js';

const ICON = 'var(--rumo-icon-md)';

export type Doing = 'name' | 'icon' | 'close' | 'reopen' | 'delete';

export function StripActions(props: {
  readonly epic: EpicEntry;
  readonly phone: boolean;
  readonly moreRef: RefObject<HTMLButtonElement | null>;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  readonly busy: Doing | null;
  readonly onRename: () => void;
  readonly onIcon: () => void;
  readonly onDelete: () => void;
  readonly onToggle: () => void;
}): ReactNode {
  const { epic, phone, busy } = props;
  const toggleLabel = epic.closed ? 'Reopen' : 'Close epic';
  const toggleIcon = epic.closed ? (
    <ArrowUUpLeft size={ICON} weight="bold" aria-hidden="true" />
  ) : (
    <Archive size={ICON} weight="bold" aria-hidden="true" />
  );
  return (
    <div className="rumo-epic-actions" role="group" aria-label="Epic actions">
      {phone ? (
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon
              ref={props.moreRef}
              variant="default"
              size="lg"
              aria-label="More"
              className="rumo-epic-more"
            >
              <DotsThree size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              leftSection={<PencilSimple size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onRename}
            >
              Rename
            </Menu.Item>
            <Menu.Item
              leftSection={<Smiley size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onIcon}
            >
              Change icon
            </Menu.Item>
            <Menu.Item
              {...DANGER_MENU_ITEM}
              leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onDelete}
            >
              Delete epic
            </Menu.Item>
            <Menu.Item leftSection={toggleIcon} onClick={props.onToggle}>
              {toggleLabel}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ) : (
        <>
          <Button
            variant="subtle"
            color="var(--rumo-danger)"
            size="compact-sm"
            leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
            onClick={props.onDelete}
          >
            Delete epic
          </Button>
          <Button
            ref={props.toggleRef}
            variant="default"
            size="compact-sm"
            leftSection={toggleIcon}
            loading={busy === 'close' || busy === 'reopen'}
            onClick={props.onToggle}
          >
            {toggleLabel}
          </Button>
        </>
      )}
    </div>
  );
}
