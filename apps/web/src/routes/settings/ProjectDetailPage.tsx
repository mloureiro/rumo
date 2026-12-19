import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';

import { CaretRight, FolderSimple } from '../../components/icons.js';
import { IconGlyph, Notice } from '../../components/index.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { PROJECTS_BASE, useProjects } from '../../projects/index.js';
import { useServers } from '../../servers/index.js';
import { useNow } from '../../time/clock.js';
import { ProjectDirectoriesSection } from './ProjectDirectoriesSection.js';
import { useDirectoryRequests, useProjectDirectories } from './project-detail-data.js';
import { SETTINGS_SECTIONS } from './settings-sections.js';
import { SettingsPageFrame } from './SettingsPageFrame.js';

export const PROJECT_SCOPE = 'This project: the folders its tasks run in, on every machine.';

const PROJECTS = SETTINGS_SECTIONS.find((section) => section.path === 'projects');

export function ProjectDetailPage(): ReactNode {
  const { id = '' } = useParams();
  const projects = useProjects();
  const presence = useMachinePresence();
  const { active } = useServers();
  const now = useNow();
  const requests = useDirectoryRequests();
  const names = presence.machines?.map((entry) => entry.machine.name);
  const data = useProjectDirectories(id, names);
  const project = projects?.projects?.find((entry) => entry.id === id);

  if (PROJECTS === undefined) return null;

  if (project === undefined) {
    return (
      <SettingsPageFrame section={PROJECTS} title="Projects" scope={null}>
        {projects?.failed === true ? (
          <Notice tone="danger">The projects could not be loaded.</Notice>
        ) : null}
        {projects !== null && projects.projects === undefined && !projects.failed ? (
          <div className="rumo-settings-skeleton" aria-hidden="true" />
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

  return (
    <SettingsPageFrame
      section={PROJECTS}
      title={project.label}
      titleIcon={
        project.icon === null ? undefined : (
          <IconGlyph
            value={project.icon}
            fallback={<FolderSimple size="1em" weight="bold" aria-hidden="true" />}
          />
        )
      }
      scope={PROJECT_SCOPE}
      crumb={
        <nav className="rumo-settings-crumb" aria-label="Breadcrumb">
          <Link to={PROJECTS_BASE}>Projects</Link>
          <CaretRight size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          <span aria-current="page">{project.label}</span>
        </nav>
      }
    >
      <ProjectDirectoriesSection
        project={project.label}
        server={active?.name ?? 'This server'}
        data={data}
        machines={presence.machines ?? []}
        now={now}
        onAdd={(machine, path) => requests.add({ machine, projectId: id, path })}
        onDismiss={requests.dismiss}
      />
    </SettingsPageFrame>
  );
}
