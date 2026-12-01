import { ActionIcon, Menu, UnstyledButton, VisuallyHidden } from '@mantine/core';
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import {
  Archive,
  ArrowUUpLeft,
  CaretDown,
  DotsThree,
  FolderSimple,
  PencilSimple,
  Plus,
  Smiley,
  SquaresFour,
  Trash,
} from '../components/icons.js';
import { DANGER_MENU_ITEM } from '../components/danger-menu-item.js';
import { useCompactShell } from '../components/layout-tier.js';
import { useToasts } from '../components/toasts.js';
import { useTaskList } from '../routes/board/board-data.js';
import { ServerScope, useServers, type ServerEntry } from '../servers/index.js';
import type { ProjectEntry } from './fetch-projects.js';
import { countByProject } from './project-counts.js';
import { ProjectDialogs, type ProjectDialog } from './ProjectDialogs.js';
import { useProjectFilter } from './project-filter.js';
import './project-menu.css';
import { useProjects } from './use-projects.js';

export const ALL_PROJECTS_LABEL = 'All projects';

const INERT_PATHS = [/^\/settings(\/|$)/, /^\/tasks\//];

const newProjectId = (): string => crypto.randomUUID();

interface Pending {
  readonly serverId: string;
  readonly dialog: ProjectDialog;
}

type Request = (serverId: string, dialog: ProjectDialog) => void;

function useGuarded(): (run: () => Promise<void>) => Promise<void> {
  const toasts = useToasts();
  return async (run) => {
    try {
      await run();
    } catch (error) {
      toasts.push(
        error instanceof Error && error.message !== '' ? error.message : 'The change failed.',
      );
      throw error;
    }
  };
}

function Glyph(props: { readonly project: ProjectEntry | null }): ReactNode {
  const { project } = props;
  if (project === null) {
    return <SquaresFour size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;
  }
  if (project.icon !== null) {
    return (
      <span className="rumo-project-emoji" aria-hidden="true">
        {project.icon}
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

function stepFocus(event: KeyboardEvent<HTMLElement>): void {
  const forward = event.key === 'ArrowDown';
  if (!forward && event.key !== 'ArrowUp') return;
  const dropdown = event.currentTarget.closest('[data-menu-dropdown]');
  if (dropdown === null) return;
  const items = [
    ...dropdown.querySelectorAll<HTMLElement>('[data-menu-item]:not([data-disabled])'),
  ].filter((item) => item.closest('[data-menu-dropdown]') === dropdown);
  const at = items.indexOf(event.currentTarget);
  const next = items[(at + (forward ? 1 : -1) + items.length) % items.length];
  event.preventDefault();
  next?.focus();
}

function ProjectRow(props: {
  readonly project: ProjectEntry;
  readonly count: number | undefined;
  readonly current: boolean;
  readonly onChoose: () => void;
  readonly onAct: (act: () => void) => void;
  readonly onRename: () => void;
  readonly onIcon: () => void;
  readonly onArchive: () => void;
  readonly onDelete: () => void;
}): ReactNode {
  const { project, onAct } = props;
  return (
    <div className="rumo-project-row">
      <Menu.Item
        className="rumo-project-item"
        leftSection={<Glyph project={project} />}
        rightSection={<Count value={props.count} />}
        aria-current={props.current ? 'true' : undefined}
        data-current={props.current ? 'true' : undefined}
        onClick={props.onChoose}
      >
        {project.label}
      </Menu.Item>
      <Menu position="bottom-end" width={200} withinPortal={false} floatingStrategy="fixed">
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            color="var(--rumo-text-muted)"
            size="lg"
            className="rumo-project-actions"
            aria-label={`Project actions for ${project.label}`}
            role="menuitem"
            tabIndex={-1}
            data-menu-item
            onKeyDown={stepFocus}
          >
            <DotsThree size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            leftSection={
              <PencilSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            }
            onClick={() => onAct(props.onRename)}
          >
            Rename
          </Menu.Item>
          <Menu.Item
            leftSection={<Smiley size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={() => onAct(props.onIcon)}
          >
            Change icon
          </Menu.Item>
          {project.isDefault ? null : (
            <Menu.Item
              leftSection={<Archive size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
              onClick={() => onAct(props.onArchive)}
            >
              Archive
            </Menu.Item>
          )}
          {project.isDefault ? null : (
            <Menu.Item
              {...DANGER_MENU_ITEM}
              leftSection={<Trash size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
              onClick={() => onAct(props.onDelete)}
            >
              Delete
            </Menu.Item>
          )}
        </Menu.Dropdown>
      </Menu>
    </div>
  );
}

function ServerGroup(props: {
  readonly server: ServerEntry;
  readonly named: boolean;
  readonly request: Request;
  readonly onDone: () => void;
}): ReactNode {
  const { server, named, request, onDone } = props;
  const data = useProjects();
  const { select } = useServers();
  const { projectId, choose } = useProjectFilter();
  const { tasks } = useTaskList();
  const toasts = useToasts();
  const guarded = useGuarded();
  const counts = useMemo(() => countByProject(tasks.data), [tasks.data]);
  if (data === null) return null;
  const projects = data.projects ?? [];
  const live = projects.filter((project) => !project.archived);
  const archived = projects.filter((project) => project.archived);
  const picked = (id: string | null) => (): void => {
    choose(id);
    select(server.id);
  };
  const run = (act: () => Promise<void>) => (): void => {
    void guarded(act).catch(() => undefined);
  };
  const askDelete = async (project: ProjectEntry): Promise<void> => {
    try {
      request(server.id, {
        kind: 'delete',
        project,
        hasTasks: await data.actions.inUse(project.id),
      });
    } catch (error) {
      toasts.push(error instanceof Error ? error.message : 'The project could not be checked.');
    }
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
        <ProjectRow
          key={project.id}
          project={project}
          count={counts.get(project.id)}
          current={project.id === projectId}
          onChoose={picked(project.id)}
          onAct={(act) => {
            onDone();
            act();
          }}
          onRename={() => request(server.id, { kind: 'rename', project })}
          onIcon={() => request(server.id, { kind: 'icon', project })}
          onArchive={run(() => data.actions.archive(project.id))}
          onDelete={() => void askDelete(project)}
        />
      ))}
      {archived.length === 0 ? null : (
        <>
          <Menu.Divider />
          <Menu.Label>Archived</Menu.Label>
          {archived.map((project) => (
            <Menu.Item
              key={project.id}
              className="rumo-project-item rumo-project-archived"
              leftSection={<Glyph project={project} />}
              rightSection={
                <span className="rumo-project-unarchive">
                  <ArrowUUpLeft size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
                  Unarchive
                </span>
              }
              aria-label={`Unarchive ${project.label}`}
              onClick={run(() => data.actions.unarchive(project.id))}
            >
              {project.label}
            </Menu.Item>
          ))}
        </>
      )}
      <Menu.Divider />
      <Menu.Item
        className="rumo-project-new"
        leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        aria-label={named ? `New project in ${server.name}` : undefined}
        onClick={() => request(server.id, { kind: 'create' })}
      >
        New project…
      </Menu.Item>
    </div>
  );
}

function ServerDialogs(props: {
  readonly pending: Pending | null;
  readonly server: ServerEntry;
  readonly onClose: () => void;
}): ReactNode {
  const { pending, server, onClose } = props;
  const data = useProjects();
  const guarded = useGuarded();
  if (data === null) return null;
  return (
    <ProjectDialogs
      dialog={pending?.serverId === server.id ? pending.dialog : null}
      onClose={onClose}
      actions={{
        create: (name, icon) =>
          guarded(() => data.actions.create({ id: newProjectId(), name, icon })),
        rename: (project, name) => guarded(() => data.actions.rename(project.id, name)),
        setIcon: (project, icon) => guarded(() => data.actions.setIcon(project.id, icon)),
        remove: (project, then) => guarded(() => data.actions.remove(project.id, then)),
      }}
    />
  );
}

export function ProjectMenu(): ReactNode {
  const data = useProjects();
  const { servers } = useServers();
  const { projectId } = useProjectFilter();
  const compact = useCompactShell();
  const { pathname } = useLocation();
  const [opened, setOpened] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  if (data === null && servers.length <= 1) return null;
  const inert = INERT_PATHS.some((path) => path.test(pathname));
  const current = data?.projects?.find((project) => project.id === projectId && !project.archived);
  const label = current?.label ?? ALL_PROJECTS_LABEL;
  const request: Request = (serverId, dialog) => setPending({ serverId, dialog });
  return (
    <>
      <Menu opened={opened && !inert} onChange={setOpened} position="bottom-start" width={300}>
        <Menu.Target>
          <UnstyledButton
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
                request={request}
                onDone={() => setOpened(false)}
              />
            </ServerScope>
          ))}
        </Menu.Dropdown>
      </Menu>
      {servers.map((server) => (
        <ServerScope key={server.id} server={server}>
          <ServerDialogs pending={pending} server={server} onClose={() => setPending(null)} />
        </ServerScope>
      ))}
    </>
  );
}
