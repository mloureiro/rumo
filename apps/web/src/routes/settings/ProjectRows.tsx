import { ActionIcon, Button, Menu } from '@mantine/core';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import type { BadgeLook } from '../../components/badge-maps.js';
import {
  Archive,
  ArrowUUpLeft,
  CaretRight,
  Check,
  DotsThree,
  FolderSimple,
  PencilSimple,
  Star,
  Trash,
} from '../../components/icons.js';
import { DANGER_MENU_ITEM } from '../../components/danger-menu-item.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { usePhone } from '../../components/layout-tier.js';
import { LookBadge } from '../../components/LookBadge.js';
import { SaveMark, type SaveMarks } from '../../components/save-marks.js';
import { IconPicker } from '../../new-task/IconPicker.js';
import { useRecentIcons } from '../../pages/index.js';
import '../../new-task/new-task.css';
import {
  UNREADABLE_PROJECT_LABEL,
  projectPageHref,
  type ProjectEntry,
} from '../../projects/index.js';
import { dayText, parseTime } from '../../time/format.js';

const ICON = 'var(--rumo-icon-md)';

const DEFAULT_LOOK: BadgeLook = {
  label: 'Default',
  icon: Star,
  weight: 'bold',
  color: 'var(--rumo-text-muted)',
  background: 'var(--rumo-surface-sunken)',
};

export const NO_DIRECTORY = 'No directory yet';
export const SEALED_ELSEWHERE = 'Sealed with another key';

const openTasks = (count: number | undefined): string | null =>
  count === undefined || count <= 0 ? null : `${count} open ${count === 1 ? 'task' : 'tasks'}`;

export const directoryCount = (count: number | undefined): string | null =>
  count === undefined
    ? null
    : count === 0
      ? NO_DIRECTORY
      : `${count} ${count === 1 ? 'directory' : 'directories'}`;

const archivedText = (archivedAt: string | null): string => {
  const at = parseTime(archivedAt);
  return at === null ? 'Archived' : `Archived ${dayText(at)}`;
};

const unreadable = (project: ProjectEntry): boolean =>
  project.name === null && project.label === UNREADABLE_PROJECT_LABEL;

function OpenProject(props: { readonly project: ProjectEntry }): ReactNode {
  const { id, label } = props.project;
  return (
    <ActionIcon
      component={Link}
      to={projectPageHref(id)}
      variant="default"
      size="lg"
      aria-label={`Open ${label}`}
    >
      <CaretRight size={ICON} weight="bold" aria-hidden="true" />
    </ActionIcon>
  );
}

function StaticGlyph(props: { readonly icon: string | null }): ReactNode {
  const folder = <FolderSimple size="var(--rumo-icon-lg)" weight="bold" />;
  return (
    <span className="rumo-project-glyph" data-static="" aria-hidden="true">
      {props.icon === null ? folder : <IconGlyph value={props.icon} fallback={folder} />}
    </span>
  );
}

export function ProjectRenameForm(props: {
  readonly project: ProjectEntry;
  readonly marks: SaveMarks;
  readonly onSave: (name: string) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const { project, marks } = props;
  const [value, setValue] = useState(project.name ?? '');
  const field = useRef<HTMLInputElement>(null);
  const trimmed = value.trim();
  const sending = marks.saving === `name:${project.id}`;
  const fieldId = useId();
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <li className="rumo-project-row" data-renaming="">
      <StaticGlyph icon={project.icon} />
      <form
        className="rumo-project-rename"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed !== '' && !sending) props.onSave(trimmed);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          props.onCancel();
        }}
      >
        <label className="rumo-project-rename-label" htmlFor={fieldId}>
          Name
        </label>
        <input
          id={fieldId}
          ref={field}
          className="rumo-project-input"
          value={value}
          onChange={(event) => setValue(event.currentTarget.value)}
        />
        <div className="rumo-project-rename-mark">
          <SaveMark marks={marks} name={`name:${project.id}`} />
        </div>
        <div className="rumo-project-actions">
          <Button
            type="button"
            variant="subtle"
            color="var(--rumo-text)"
            size="compact-sm"
            onClick={props.onCancel}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="default"
            size="compact-sm"
            leftSection={<Check size={ICON} weight="bold" aria-hidden="true" />}
            disabled={trimmed === '' || sending}
          >
            Save name
          </Button>
        </div>
      </form>
    </li>
  );
}

export function ProjectRow(props: {
  readonly project: ProjectEntry;
  readonly count: number | undefined;
  readonly directories: number | undefined;
  readonly marks: SaveMarks;
  readonly checking: boolean;
  readonly archiving: boolean;
  readonly onIcon: (icon: string | null) => void;
  readonly onRename: () => void;
  readonly onArchive: () => void;
  readonly onDelete: () => void;
}): ReactNode {
  const { project, marks } = props;
  const { id, label } = project;
  const phone = usePhone();
  const recentIcons = useRecentIcons();
  const named = project.name !== null;
  const meta = [
    unreadable(project) ? SEALED_ELSEWHERE : null,
    openTasks(props.count),
    directoryCount(props.directories),
  ].filter((part): part is string => part !== null);
  return (
    <li className="rumo-project-row" data-menu={phone ? '' : undefined}>
      <span className="rumo-project-glyph" data-focus={`glyph:${id}`}>
        <IconPicker
          value={project.icon ?? ''}
          name={label}
          recent={recentIcons.icons}
          empty={<FolderSimple size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />}
          onChange={(icon) => {
            recentIcons.record(icon);
            props.onIcon(icon === '' ? null : icon);
          }}
        />
      </span>
      <div className="rumo-settings-row-body">
        <div className="rumo-settings-row-head">
          <Link className="rumo-settings-row-title" to={projectPageHref(id)}>
            {label}
          </Link>
          {project.isDefault && named ? <LookBadge look={DEFAULT_LOOK} /> : null}
          <SaveMark marks={marks} name={`name:${id}`} />
          <SaveMark marks={marks} name={`icon:${id}`} />
          <SaveMark marks={marks} name={`archive:${id}`} />
          <SaveMark marks={marks} name={`check:${id}`} />
        </div>
        {meta.length === 0 ? null : (
          <span className="rumo-settings-row-meta">
            {meta.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </span>
        )}
      </div>
      {phone ? (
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
            {project.isDefault ? null : (
              <Menu.Item
                leftSection={<Archive size={ICON} weight="bold" aria-hidden="true" />}
                onClick={props.onArchive}
              >
                Archive
              </Menu.Item>
            )}
            {project.isDefault ? null : (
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
      ) : (
        <div className="rumo-project-actions">
          {project.isDefault ? null : (
            <Button
              variant="subtle"
              color="var(--rumo-danger)"
              size="compact-sm"
              leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
              aria-label={`Delete ${label}`}
              loading={props.checking}
              data-focus={`delete:${id}`}
              onClick={props.onDelete}
            >
              Delete
            </Button>
          )}
          {project.isDefault ? null : (
            <Button
              variant="default"
              size="compact-sm"
              leftSection={<Archive size={ICON} weight="bold" aria-hidden="true" />}
              aria-label={`Archive ${label}`}
              loading={props.archiving}
              data-focus={`archive:${id}`}
              onClick={props.onArchive}
            >
              Archive
            </Button>
          )}
          <Button
            variant="default"
            size="compact-sm"
            leftSection={<PencilSimple size={ICON} weight="bold" aria-hidden="true" />}
            aria-label={`Rename ${label}`}
            data-focus={`rename:${id}`}
            onClick={props.onRename}
          >
            Rename
          </Button>
        </div>
      )}
      <OpenProject project={project} />
    </li>
  );
}

export function ArchivedProjectRow(props: {
  readonly project: ProjectEntry;
  readonly marks: SaveMarks;
  readonly checking: boolean;
  readonly unarchiving: boolean;
  readonly directories: number | undefined;
  readonly onUnarchive: () => void;
  readonly onDelete: () => void;
}): ReactNode {
  const { project, marks } = props;
  const { id, label } = project;
  return (
    <li className="rumo-project-row" data-archived="">
      <StaticGlyph icon={project.icon} />
      <div className="rumo-settings-row-body">
        <div className="rumo-settings-row-head">
          <Link className="rumo-settings-row-title" to={projectPageHref(id)}>
            {label}
          </Link>
          <SaveMark marks={marks} name={`archive:${id}`} />
          <SaveMark marks={marks} name={`check:${id}`} />
        </div>
        <span className="rumo-settings-row-meta">
          <span>{archivedText(project.archivedAt)}</span>
          {directoryCount(props.directories) === null ? null : (
            <span>{directoryCount(props.directories)}</span>
          )}
        </span>
      </div>
      <div className="rumo-project-actions">
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
          size="compact-sm"
          leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`Delete ${label}`}
          loading={props.checking}
          data-focus={`delete:${id}`}
          onClick={props.onDelete}
        >
          Delete
        </Button>
        <Button
          variant="default"
          size="compact-sm"
          leftSection={<ArrowUUpLeft size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`Unarchive ${label}`}
          loading={props.unarchiving}
          data-focus={`unarchive:${id}`}
          onClick={props.onUnarchive}
        >
          Unarchive
        </Button>
      </div>
      <OpenProject project={project} />
    </li>
  );
}
