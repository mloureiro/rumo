import { ActionIcon, Button, Menu } from '@mantine/core';
import type { ReactNode } from 'react';

import { DANGER_MENU_ITEM } from '../../components/danger-menu-item.js';
import {
  Archive,
  ArrowUUpLeft,
  DotsThree,
  FolderSimple,
  PencilSimple,
  Trash,
} from '../../components/icons.js';
import { IconPicker } from '../../new-task/IconPicker.js';
import { useRecentIcons } from '../../pages/index.js';
import '../../new-task/new-task.css';
import type { ProjectEntry } from '../../projects/index.js';
import type { ProjectControlProps } from './use-project-management.js';

const ICON = 'var(--rumo-icon-md)';

export function ProjectGlyphPicker(props: {
  readonly project: ProjectEntry;
  readonly onIcon: (icon: string | null) => void;
}): ReactNode {
  const { project } = props;
  const recentIcons = useRecentIcons();
  return (
    <span className="rumo-project-glyph" data-focus={`glyph:${project.id}`}>
      <IconPicker
        value={project.icon ?? ''}
        name={project.label}
        recent={recentIcons.icons}
        empty={<FolderSimple size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />}
        onChange={(icon) => {
          recentIcons.record(icon);
          props.onIcon(icon === '' ? null : icon);
        }}
      />
    </span>
  );
}

export function ProjectControls(
  props: ProjectControlProps & {
    readonly project: ProjectEntry;
    readonly menu: boolean;
    readonly head?: boolean;
  },
): ReactNode {
  const { project } = props;
  const { id, label, archived, isDefault } = project;
  const archiveLabel = archived ? 'Unarchive' : 'Archive';
  const ArchiveGlyph = archived ? ArrowUUpLeft : Archive;
  const onArchive = archived ? props.onUnarchive : props.onArchive;
  if (props.menu) {
    return (
      <Menu position="bottom-end" width={200}>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="var(--rumo-text-muted)"
            size={44}
            aria-label={`Actions of ${label}`}
            loading={props.checking || props.archiving}
            data-more={id}
          >
            <DotsThree size={ICON} weight="bold" aria-hidden="true" />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            leftSection={<PencilSimple size={ICON} weight="bold" aria-hidden="true" />}
            onClick={props.onRename}
          >
            Rename
          </Menu.Item>
          {isDefault ? null : (
            <Menu.Item
              leftSection={<ArchiveGlyph size={ICON} weight="bold" aria-hidden="true" />}
              onClick={onArchive}
            >
              {archiveLabel}
            </Menu.Item>
          )}
          {isDefault ? null : (
            <Menu.Item
              {...DANGER_MENU_ITEM}
              leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onDelete}
            >
              Delete
            </Menu.Item>
          )}
        </Menu.Dropdown>
      </Menu>
    );
  }
  return (
    <div className="rumo-project-actions">
      {isDefault ? null : (
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
          size="xs"
          leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`Delete ${label}`}
          loading={props.checking}
          data-focus={`delete:${id}`}
          onClick={props.onDelete}
        >
          Delete
        </Button>
      )}
      {isDefault ? null : (
        <Button
          {...(props.head && archived
            ? { variant: 'default', className: 'rumo-button-accent' }
            : { variant: 'subtle', color: 'var(--rumo-text)' })}
          size="xs"
          leftSection={<ArchiveGlyph size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`${archiveLabel} ${label}`}
          loading={props.archiving}
          data-focus={`${archiveLabel.toLowerCase()}:${id}`}
          onClick={onArchive}
        >
          {archiveLabel}
        </Button>
      )}
      <Button
        {...(props.head && !archived
          ? { variant: 'default' }
          : { variant: 'subtle', color: 'var(--rumo-text)' })}
        size="xs"
        leftSection={<PencilSimple size={ICON} weight="bold" aria-hidden="true" />}
        aria-label={`Rename ${label}`}
        data-focus={`rename:${id}`}
        onClick={props.onRename}
      >
        Rename
      </Button>
    </div>
  );
}
