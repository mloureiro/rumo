import { ActionIcon, Button } from '@mantine/core';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { CaretRight, Check, FolderSimple, Warning, WarningCircle } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { usePhone } from '../../components/layout-tier.js';
import { SaveMark, type SaveMarks } from '../../components/save-marks.js';
import { SilentReason, useSilentReason } from '../../components/index.js';
import {
  UNREADABLE_PROJECT_LABEL,
  projectPageHref,
  type ProjectEntry,
} from '../../projects/index.js';

import { ProjectControls, ProjectGlyphPicker } from './ProjectControls.js';
import type { ProjectControlProps } from './use-project-management.js';
import { addedOn } from '../../time/format.js';

const ICON = 'var(--rumo-icon-md)';

export function DefaultTag(): ReactNode {
  return <span className="rumo-settings-tag">Default</span>;
}

export function ArchivedTag(props: { readonly archivedAt: string | null }): ReactNode {
  return <span className="rumo-settings-tag">{archivedText(props.archivedAt)}</span>;
}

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

export interface FolderState {
  readonly unreadable: number;
  readonly offlineOn: string | null;
  readonly awayWord: 'stopped' | 'offline';
}

export const NO_FOLDER_STATE: FolderState = {
  unreadable: 0,
  offlineOn: null,
  awayWord: 'offline',
};

function DirectoriesFact(props: {
  readonly count: number | undefined;
  readonly folders: FolderState;
}): ReactNode {
  const { count, folders } = props;
  const text = directoryCount(count);
  if (count === 0) {
    return (
      <span data-tone="danger">
        <WarningCircle size="var(--rumo-icon-sm)" weight="fill" aria-hidden="true" />
        {text}
      </span>
    );
  }
  if (text !== null && folders.offlineOn !== null) {
    return (
      <span data-tone="warning">
        <Warning size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        {text}, on {folders.offlineOn} ({folders.awayWord})
      </span>
    );
  }
  if (text !== null && folders.unreadable > 0) {
    return (
      <span>
        {text} ({folders.unreadable} unreadable)
      </span>
    );
  }
  return text === null ? null : <span>{text}</span>;
}

export const archivedText = (archivedAt: string | null): string => {
  return archivedAt === null ? 'Archived' : `Archived ${addedOn(archivedAt)}`;
};

const unreadable = (project: ProjectEntry): boolean =>
  project.name === null && project.label === UNREADABLE_PROJECT_LABEL;

function OpenProject(props: { readonly project: ProjectEntry }): ReactNode {
  const { id, label } = props.project;
  return (
    <ActionIcon
      component={Link}
      to={projectPageHref(id)}
      variant="subtle"
      color="var(--rumo-text-muted)"
      size={28}
      aria-label={`Open ${label}`}
    >
      <CaretRight size={ICON} weight="bold" aria-hidden="true" />
    </ActionIcon>
  );
}

export function StaticGlyph(props: { readonly icon: string | null }): ReactNode {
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
  const silent = useSilentReason('Save name');
  const silentId = useId();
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
          if (trimmed !== '' && !sending && silent === null) props.onSave(trimmed);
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
            disabled={trimmed === '' || sending || silent !== null}
            aria-describedby={silent === null ? undefined : silentId}
          >
            Save name
          </Button>
        </div>
        <SilentReason id={silentId} reason={silent} />
      </form>
    </li>
  );
}

export function ProjectRow(
  props: ProjectControlProps & {
    readonly project: ProjectEntry;
    readonly count: number | undefined;
    readonly directories: number | undefined;
    readonly folders: FolderState;
    readonly marks: SaveMarks;
  },
): ReactNode {
  const { project, count, directories, folders, marks, ...controls } = props;
  const { id, label } = project;
  const phone = usePhone();
  const named = project.name !== null;
  const meta = [unreadable(project) ? SEALED_ELSEWHERE : null, openTasks(count)].filter(
    (part): part is string => part !== null,
  );
  return (
    <li className="rumo-project-row" data-menu={phone ? '' : undefined}>
      <ProjectGlyphPicker project={project} onIcon={controls.onIcon} />
      <div className="rumo-settings-row-body">
        <div className="rumo-settings-row-head">
          <Link className="rumo-settings-row-title" to={projectPageHref(id)}>
            {label}
          </Link>
          {project.isDefault && named ? <DefaultTag /> : null}
          <SaveMark marks={marks} name={`name:${id}`} />
          <SaveMark marks={marks} name={`icon:${id}`} />
          <SaveMark marks={marks} name={`archive:${id}`} />
          <SaveMark marks={marks} name={`check:${id}`} />
        </div>
        {meta.length === 0 && directories === undefined ? null : (
          <span className="rumo-settings-row-meta">
            {meta.map((part) => (
              <span key={part}>{part}</span>
            ))}
            <DirectoriesFact count={directories} folders={folders} />
          </span>
        )}
      </div>
      <ProjectControls {...controls} project={project} menu={phone} />
      <OpenProject project={project} />
    </li>
  );
}

export function ArchivedProjectRow(
  props: ProjectControlProps & {
    readonly project: ProjectEntry;
    readonly marks: SaveMarks;
    readonly directories: number | undefined;
    readonly folders: FolderState;
  },
): ReactNode {
  const { project, marks, directories, folders, ...controls } = props;
  const { id, label } = project;
  const phone = usePhone();
  return (
    <li className="rumo-project-row" data-archived="" data-menu={phone ? '' : undefined}>
      <StaticGlyph icon={project.icon} />
      <div className="rumo-settings-row-body">
        <div className="rumo-settings-row-head">
          <Link className="rumo-settings-row-title" to={projectPageHref(id)}>
            {label}
          </Link>
          <ArchivedTag archivedAt={project.archivedAt} />
          <SaveMark marks={marks} name={`name:${id}`} />
          <SaveMark marks={marks} name={`archive:${id}`} />
          <SaveMark marks={marks} name={`check:${id}`} />
        </div>
        {directories === undefined ? null : (
          <span className="rumo-settings-row-meta">
            <DirectoriesFact count={directories} folders={folders} />
          </span>
        )}
      </div>
      <ProjectControls {...controls} project={project} menu={phone} />
      <OpenProject project={project} />
    </li>
  );
}
