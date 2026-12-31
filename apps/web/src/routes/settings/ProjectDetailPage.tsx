import { useRef, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';

import { CaretLeft, Info } from '../../components/icons.js';
import { LoadingShape, Notice, usePhone } from '../../components/index.js';
import { SaveMark } from '../../components/save-marks.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { PROJECTS_BASE, useProjects, type ProjectsData } from '../../projects/index.js';
import { useNow } from '../../time/clock.js';
import { ProjectDefaultsSection } from './ProjectDefaultsSection.js';
import { ProjectDirectoriesSection } from './ProjectDirectoriesSection.js';
import { ProjectControls, ProjectGlyphPicker } from './ProjectControls.js';
import { ProjectDeleteDialog } from './ProjectDeleteDialog.js';
import { useReturnToProjects } from './project-return.js';
import { ArchivedTag, DefaultTag, ProjectRenameForm, StaticGlyph } from './ProjectRows.js';
import { PROJECTS_LEAD } from './ProjectsPanel.js';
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
            {project.isDefault ? <DefaultTag /> : null}
            {project.archived ? <ArchivedTag archivedAt={project.archivedAt} /> : null}
            {management.renaming === id ? null : <SaveMark marks={marks} name={`name:${id}`} />}
            <SaveMark marks={marks} name={`icon:${id}`} />
            <SaveMark marks={marks} name={`archive:${id}`} />
            <SaveMark marks={marks} name={`check:${id}`} />
          </span>
        }
        action={<ProjectControls {...controls} project={project} menu={phone} head />}
        lead={PROJECT_SCOPE}
        crumb={
          <Link className="rumo-settings-up" to={PROJECTS_BASE}>
            <CaretLeft size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            Projects
          </Link>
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
        {project.archived ? (
          <div className="rumo-settings-notice">
            <Info size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            <p>{PROJECTS_LEAD}</p>
          </div>
        ) : null}
        <ProjectCounts projectId={id} archived={project.archived} />
        <ProjectDirectoriesSection
          projectId={id}
          project={project.label}
          archived={project.archived}
          data={data}
          machines={presence.machines ?? []}
          projects={projects.projects}
          now={now}
        />
        <ProjectDefaultsSection projectId={id} archived={project.archived} />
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
