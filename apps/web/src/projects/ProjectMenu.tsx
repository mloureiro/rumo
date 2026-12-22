import { Menu, UnstyledButton, VisuallyHidden } from '@mantine/core';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import { CaretDown, FolderSimple, Plus, SquaresFour } from '../components/icons.js';
import { IconGlyph } from '../components/IconGlyph.js';
import { useCompactShell } from '../components/layout-tier.js';
import { useTaskListOwnedIf } from '../tasks/task-list.js';
import { ServerScope, useServers, type ServerEntry } from '../servers/index.js';
import type { ProjectEntry } from './fetch-projects.js';
import { newProjectId } from './new-project-id.js';
import { countByProject } from './project-counts.js';
import { NewProjectDialog } from './NewProjectDialog.js';
import { useProjectFilter } from './project-filter.js';
import './project-menu.css';
import { useProjects } from './use-projects.js';

export const ALL_PROJECTS_LABEL = 'All projects';

const INERT_PATHS = [/^\/settings(\/|$)/, /^\/tasks\//];

function Glyph(props: { readonly project: ProjectEntry | null }): ReactNode {
  const { project } = props;
  if (project === null) {
    return <SquaresFour size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;
  }
  if (project.icon !== null) {
    return (
      <span className="rumo-project-emoji" aria-hidden="true">
        <IconGlyph
          value={project.icon}
          fallback={<FolderSimple size="1em" weight="bold" aria-hidden="true" />}
        />
      </span>
    );
  }
  return <FolderSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;
}

function Count(props: { readonly value: number | undefined }): ReactNode {
  if (props.value === undefined || props.value <= 0) return null;
  return (
    <>
      <span className="rumo-project-count" aria-hidden="true">
        {props.value}
      </span>
      <VisuallyHidden>{`${props.value} open ${props.value === 1 ? 'task' : 'tasks'}`}</VisuallyHidden>
    </>
  );
}

function ServerGroup(props: {
  readonly server: ServerEntry;
  readonly named: boolean;
  readonly owner: boolean;
  readonly onCreate: () => void;
}): ReactNode {
  const { server, named, owner, onCreate } = props;
  const data = useProjects();
  const { select } = useServers();
  const { projectId, choose } = useProjectFilter();
  const { tasks } = useTaskListOwnedIf(owner);
  const counts = useMemo(() => countByProject(tasks.data), [tasks.data]);
  if (data === null) return null;
  const live = (data.projects ?? []).filter((project) => !project.archived);
  const picked = (id: string | null) => (): void => {
    choose(id);
    select(server.id);
  };
  return (
    <div role="group" aria-label={server.name}>
      {named ? <Menu.Label>{server.name}</Menu.Label> : null}
      <Menu.Item
        className="rumo-project-item"
        leftSection={<Glyph project={null} />}
        rightSection={<Count value={tasks.data?.length} />}
        aria-current={projectId === null ? 'true' : undefined}
        data-current={projectId === null ? 'true' : undefined}
        onClick={picked(null)}
      >
        {ALL_PROJECTS_LABEL}
      </Menu.Item>
      <Menu.Divider />
      {live.map((project) => (
        <Menu.Item
          key={project.id}
          className="rumo-project-item"
          leftSection={<Glyph project={project} />}
          rightSection={<Count value={counts.get(project.id)} />}
          aria-current={project.id === projectId ? 'true' : undefined}
          data-current={project.id === projectId ? 'true' : undefined}
          onClick={picked(project.id)}
        >
          {project.label}
        </Menu.Item>
      ))}
      <Menu.Divider />
      <Menu.Item
        className="rumo-project-new"
        leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        aria-label={named ? `New project in ${server.name}` : undefined}
        onClick={onCreate}
      >
        New project…
      </Menu.Item>
    </div>
  );
}

function ServerCreateDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const data = useProjects();
  if (data === null) return null;
  return (
    <NewProjectDialog
      opened={props.opened}
      onClose={props.onClose}
      create={(name, icon) => data.actions.create({ id: newProjectId(), name, icon })}
    />
  );
}

export function ProjectMenu(): ReactNode {
  const data = useProjects();
  const { servers, viewed } = useServers();
  const { projectId } = useProjectFilter();
  const compact = useCompactShell();
  const { pathname } = useLocation();
  const [opened, setOpened] = useState(false);
  const [creatingOn, setCreatingOn] = useState<string | null>(null);
  const pill = useRef<HTMLButtonElement>(null);
  if (data === null && servers.length <= 1) return null;
  const inert = INERT_PATHS.some((path) => path.test(pathname));
  const current = data?.projects?.find((project) => project.id === projectId && !project.archived);
  const label = current?.label ?? ALL_PROJECTS_LABEL;
  return (
    <>
      <Menu opened={opened && !inert} onChange={setOpened} position="bottom-start" width={300}>
        <Menu.Target>
          <UnstyledButton
            ref={pill}
            className="rumo-project-pill"
            data-compact={compact ? 'true' : undefined}
            aria-label={`Project: ${label}`}
            disabled={inert}
          >
            <Glyph project={current ?? null} />
            <span className="rumo-project-pill-label">{label}</span>
            <CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown className="rumo-project-menu" data-compact={compact ? 'true' : undefined}>
          {servers.map((server) => (
            <ServerScope key={server.id} server={server}>
              <ServerGroup
                server={server}
                named={servers.length > 1}
                owner={!viewed.some((entry) => entry.id === server.id)}
                onCreate={() => {
                  pill.current?.focus();
                  setCreatingOn(server.id);
                }}
              />
            </ServerScope>
          ))}
        </Menu.Dropdown>
      </Menu>
      {servers.map((server) => (
        <ServerScope key={server.id} server={server}>
          <ServerCreateDialog
            opened={creatingOn === server.id}
            onClose={() => setCreatingOn(null)}
          />
        </ServerScope>
      ))}
    </>
  );
}
