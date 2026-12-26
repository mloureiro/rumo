import { useRef, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';

import { CaretRight } from '../../components/icons.js';
import { LoadingShape, Notice, usePhone } from '../../components/index.js';
import { LookBadge } from '../../components/LookBadge.js';
import { SaveMark } from '../../components/save-marks.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { PROJECTS_BASE, useProjects, type ProjectsData } from '../../projects/index.js';
import { useNow } from '../../time/clock.js';
import { ProjectDirectoriesSection } from './ProjectDirectoriesSection.js';
import { ProjectControls, ProjectGlyphPicker } from './ProjectControls.js';
import { ProjectDeleteDialog } from './ProjectDeleteDialog.js';
import { useReturnToProjects } from './project-return.js';
import { DEFAULT_LOOK, ProjectRenameForm, StaticGlyph, archivedText } from './ProjectRows.js';
import { useProjectDirectories } from './project-detail-data.js';
import { SETTINGS_SECTIONS, type SettingsSection } from './settings-sections.js';
import { SettingsPageFrame } from './SettingsPageFrame.js';
import {
  ProjectCounts,
  ProjectEpicsSection,
  ProjectSchedulesSection,
} from './ProjectWorkSections.js';
import { useProjectManagement } from './use-project-management.js';

export const PROJECT_SCOPE = 'This project: the folders its tasks run in, on every machine.';

const PROJECTS = SETTINGS_SECTIONS.find((section) => section.path === 'projects');

function MissingProject(props: {
  readonly section: SettingsSection;
  readonly projects: ProjectsData | null;
}): ReactNode {
  const { projects } = props;
  return (
    <SettingsPageFrame section={props.section} title="Projects" lead={null}>
      {projects?.failed === true ? (
        <Notice tone="danger">The projects could not be loaded.</Notice>
      ) : null}
      {projects !== null && projects.projects === undefined && !projects.failed ? (
        <LoadingShape shape="card" />
      ) : null}
      {projects === null || projects.projects !== undefined ? (
        <div className="rumo-settings-empty">
          <p>No project with that id.</p>
          <Link to={PROJECTS_BASE}>Back to Projects</Link>
        </div>
      ) : null}
    </SettingsPageFrame>
  );
}

function ProjectDetail(props: {
  readonly id: string;
  readonly section: SettingsSection;
  readonly projects: ProjectsData;
}): ReactNode {
  const { id, section, projects } = props;
  const presence = useMachinePresence();
  const now = useNow();
  const phone = usePhone();
  const scope = useRef<HTMLDivElement>(null);
  const onRemoved = useReturnToProjects(projects.serverId);
  const management = useProjectManagement({ data: projects, scope, onRemoved });
  const names = presence.machines?.map((entry) => entry.machine.name);
  const data = useProjectDirectories(id, names);
  const project =
    projects.projects?.find((entry) => entry.id === id) ?? management.deleting?.project;

  if (project === undefined) return <MissingProject section={section} projects={projects} />;

  const { marks } = management;
  const controls = management.controlsOf(project);
  return (
    <div ref={scope} className="rumo-project-page">
      <SettingsPageFrame
        section={section}
        title={project.label}
        titleStart={
          project.archived ? (
            <StaticGlyph icon={project.icon} />
          ) : (
            <ProjectGlyphPicker project={project} onIcon={controls.onIcon} />
          )
        }
        titleEnd={
          <span className="rumo-title-marks">
            {project.isDefault && project.name !== null ? <LookBadge look={DEFAULT_LOOK} /> : null}
            {project.archived ? (
              <span className="rumo-settings-count-text">{archivedText(project.archivedAt)}</span>
            ) : null}
            {management.renaming === id ? null : <SaveMark marks={marks} name={`name:${id}`} />}
            <SaveMark marks={marks} name={`icon:${id}`} />
            <SaveMark marks={marks} name={`archive:${id}`} />
            <SaveMark marks={marks} name={`check:${id}`} />
          </span>
        }
        action={<ProjectControls {...controls} project={project} menu={phone} />}
        lead={PROJECT_SCOPE}
        crumb={
          <nav className="rumo-settings-crumb" aria-label="Breadcrumb">
            <Link to={PROJECTS_BASE}>Projects</Link>
            <CaretRight size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            <span aria-current="page">{project.label}</span>
          </nav>
        }
      >
        {management.renaming === id ? (
          <ul className="rumo-settings-rows rumo-project-list" aria-label="Rename project">
            <ProjectRenameForm
              project={project}
              marks={marks}
              onSave={(name) => management.rename(project, name)}
              onCancel={() => management.cancelRename(project)}
            />
          </ul>
        ) : null}
        <ProjectCounts projectId={id} archived={project.archived} />
        <ProjectDirectoriesSection
          projectId={id}
          project={project.label}
          data={data}
          machines={presence.machines ?? []}
          projects={projects.projects}
          now={now}
        />
        <ProjectEpicsSection projectId={id} />
        <ProjectSchedulesSection projectId={id} archived={project.archived} />
      </SettingsPageFrame>
      <ProjectDeleteDialog
        request={management.deleting}
        defaultLabel={management.defaultLabel}
        remove={management.remove}
        onClose={management.closeDelete}
      />
    </div>
  );
}

export function ProjectDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const projects = useProjects();

  if (PROJECTS === undefined) return null;

  return projects === null ? (
    <MissingProject section={PROJECTS} projects={null} />
  ) : (
    <ProjectDetail key={id} id={id} section={PROJECTS} projects={projects} />
  );
}
