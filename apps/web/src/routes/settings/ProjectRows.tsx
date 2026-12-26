import { ActionIcon, Button } from '@mantine/core';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import type { BadgeLook } from '../../components/badge-maps.js';
import { CaretRight, Check, FolderSimple, Star, WarningCircle } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { usePhone } from '../../components/layout-tier.js';
import { LookBadge } from '../../components/LookBadge.js';
import { SaveMark, type SaveMarks } from '../../components/save-marks.js';
import {
  UNREADABLE_PROJECT_LABEL,
  projectPageHref,
  type ProjectEntry,
} from '../../projects/index.js';

import { ProjectControls, ProjectGlyphPicker } from './ProjectControls.js';
import type { ProjectControlProps } from './use-project-management.js';
import { addedOn } from '../../time/format.js';

const ICON = 'var(--rumo-icon-md)';

export const DEFAULT_LOOK: BadgeLook = {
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
      variant="default"
      size="lg"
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

export function ProjectRow(
  props: ProjectControlProps & {
    readonly project: ProjectEntry;
    readonly count: number | undefined;
    readonly directories: number | undefined;
    readonly marks: SaveMarks;
  },
): ReactNode {
  const { project, count, directories, marks, ...controls } = props;
  const { id, label } = project;
  const phone = usePhone();
  const named = project.name !== null;
  const meta = [
    unreadable(project) ? SEALED_ELSEWHERE : null,
    openTasks(count),
    directoryCount(directories),
  ].filter((part): part is string => part !== null);
  return (
    <li className="rumo-project-row" data-menu={phone ? '' : undefined}>
      <ProjectGlyphPicker project={project} onIcon={controls.onIcon} />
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
            {meta.map((part) =>
              part === NO_DIRECTORY ? (
                <span key={part} data-tone="danger">
                  <WarningCircle size="var(--rumo-icon-sm)" weight="fill" aria-hidden="true" />
                  {part}
                </span>
              ) : (
                <span key={part}>{part}</span>
              ),
            )}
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
  },
): ReactNode {
  const { project, marks, directories, ...controls } = props;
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
          <SaveMark marks={marks} name={`name:${id}`} />
          <SaveMark marks={marks} name={`archive:${id}`} />
          <SaveMark marks={marks} name={`check:${id}`} />
        </div>
        <span className="rumo-settings-row-meta">
          <span>{archivedText(project.archivedAt)}</span>
          {directoryCount(directories) === null ? null : <span>{directoryCount(directories)}</span>}
        </span>
      </div>
      <ProjectControls {...controls} project={project} menu={phone} />
      <OpenProject project={project} />
    </li>
  );
}
