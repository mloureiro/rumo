import { Button } from '@mantine/core';
import { useMemo, useRef, useState, type ReactNode } from 'react';

import { CloudSlash, HardDrives, Plus } from '../../components/icons.js';
import { LoadFailed, LoadingShape } from '../../components/index.js';
import { useKeys } from '../../keys/index.js';
import { usePage } from '../../pages/index.js';
import {
  NewProjectDialog,
  useProjects,
  type ProjectEntry,
  type ProjectsData,
} from '../../projects/index.js';
import { countByProject } from '../../projects/project-counts.js';
import { notOffered, ServerScope, useServers, type ServerEntry } from '../../servers/index.js';
import { useTaskList } from '../../tasks/task-list.js';
import {
  UNREADABLE_DIRECTORY,
  useDeclaredDirectories,
  useProjectDirectoryCounts,
} from '../../projects/declared-directories.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { ProjectDeleteDialog } from './ProjectDeleteDialog.js';
import {
  ArchivedProjectRow,
  NO_FOLDER_STATE,
  ProjectRenameForm,
  ProjectRow,
  type FolderState,
} from './ProjectRows.js';
import { Unavailable } from './settings-parts.js';
import { useProjectManagement } from './use-project-management.js';
import { useReturnFocus } from './project-return.js';

export const PROJECTS_LEAD =
  'Archived projects leave the project pill and the New task form; their tasks stay where they are.';
export const PROJECTS_FAILED = 'The projects could not be loaded.';
export const PROJECTS_NOT_OFFERED = `${notOffered('projects')} Update the server to manage them here.`;
export const unlockToManage = (server: string): string =>
  `Unlock ${server} to manage its projects.`;

const ICON = 'var(--rumo-icon-md)';

function useFolderStates(): ReadonlyMap<string, FolderState> {
  const presence = useMachinePresence();
  const declared = useDeclaredDirectories(presence.machines?.map(({ machine }) => machine.name));
  const states = new Map<string, FolderState>();
  if (!declared.settled || declared.failed) return states;
  const online = new Map(presence.machines?.map((entry) => [entry.machine.name, entry.online]));
  const stopped = new Map(presence.machines?.map((entry) => [entry.machine.name, entry.stopped]));
  for (const projectId of new Set(declared.directories.map((folder) => folder.projectId))) {
    const folders = declared.directories.filter((folder) => folder.projectId === projectId);
    const machines = [...new Set(folders.map((folder) => folder.machine))];
    states.set(projectId, {
      unreadable: folders.filter((folder) => folder.path === UNREADABLE_DIRECTORY).length,
      offlineOn: machines.every((name) => online.get(name) === false) ? machines.join(', ') : null,
      awayWord: machines.every((name) => stopped.get(name)) ? 'stopped' : 'offline',
    });
  }
  return states;
}

function ProjectsBody(props: {
  readonly server: ServerEntry;
  readonly headingId: string;
  readonly data: ProjectsData;
  readonly focusNew: () => void;
}): ReactNode {
  const { server, headingId, data, focusNew } = props;
  const { projects } = data;
  const { tasks } = useTaskList();
  const scope = useRef<HTMLDivElement>(null);
  const management = useProjectManagement({
    data,
    scope,
    focusNew,
    initialFocus: useReturnFocus(data.serverId),
  });
  const { marks } = management;
  const counts = useMemo(() => countByProject(tasks.data), [tasks.data]);
  const directoryCounts = useProjectDirectoryCounts();
  const directoriesOf = (id: string): number | undefined =>
    directoryCounts === undefined ? undefined : (directoryCounts.get(id) ?? 0);
  const folderStates = useFolderStates();
  const foldersOf = (id: string): FolderState => folderStates.get(id) ?? NO_FOLDER_STATE;

  if (projects === undefined) {
    return data.failed ? (
      <LoadFailed onRetry={data.retry}>{PROJECTS_FAILED}</LoadFailed>
    ) : (
      <LoadingShape shape="rows" />
    );
  }

  const live = projects.filter((project) => !project.archived);
  const archived = projects.filter((project) => project.archived);
  const renameForm = (project: ProjectEntry): ReactNode => (
    <ProjectRenameForm
      key={project.id}
      project={project}
      marks={marks}
      onSave={(name) => management.rename(project, name)}
      onCancel={() => management.cancelRename(project)}
    />
  );

  return (
    <div ref={scope} className="rumo-projects-body rumo-settings-sheet">
      {live.length === 0 ? null : (
        <ul
          className="rumo-settings-rows rumo-project-list"
          aria-label={`Projects of ${server.name}`}
        >
          {live.map((project) =>
            management.renaming === project.id ? (
              renameForm(project)
            ) : (
              <ProjectRow
                key={project.id}
                project={project}
                count={counts.get(project.id)}
                directories={directoriesOf(project.id)}
                folders={foldersOf(project.id)}
                marks={marks}
                {...management.controlsOf(project)}
              />
            ),
          )}
        </ul>
      )}
      {archived.length === 0 ? null : (
        <section aria-labelledby={`${headingId}-archived`}>
          <div className="rumo-settings-band">
            <h2 className="rumo-overline" id={`${headingId}-archived`}>
              Archived
            </h2>
            <p>{PROJECTS_LEAD}</p>
          </div>
          <ul
            className="rumo-settings-rows rumo-project-list"
            aria-label={`Archived projects of ${server.name}`}
          >
            {archived.map((project) =>
              management.renaming === project.id ? (
                renameForm(project)
              ) : (
                <ArchivedProjectRow
                  key={project.id}
                  project={project}
                  marks={marks}
                  directories={directoriesOf(project.id)}
                  folders={foldersOf(project.id)}
                  {...management.controlsOf(project)}
                />
              ),
            )}
          </ul>
        </section>
      )}
      <ProjectDeleteDialog
        request={management.deleting}
        defaultLabel={management.defaultLabel}
        remove={management.remove}
        onClose={management.closeDelete}
      />
    </div>
  );
}

function ServerProjects(props: {
  readonly server: ServerEntry;
  readonly named: boolean;
}): ReactNode {
  const { server, named } = props;
  const page = usePage();
  const { state } = useKeys();
  const data = useProjects();
  const [creating, setCreating] = useState(false);
  const newButton = useRef<HTMLButtonElement>(null);
  const headingId = `rumo-projects-${server.id}`;
  if (page === null) {
    return (
      <section className="rumo-projects-server" aria-labelledby={headingId}>
        <div className="rumo-settings-server-head">
          <HardDrives size={ICON} weight="bold" aria-hidden="true" />
          <h2 id={headingId}>{server.name}</h2>
        </div>
        {state.status === 'locked' ? (
          <p className="rumo-settings-note">{unlockToManage(server.name)}</p>
        ) : null}
      </section>
    );
  }
  const add =
    data === null ? null : (
      <Button
        ref={newButton}
        variant="default"
        className={named ? undefined : 'rumo-settings-page-action'}
        leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
        onClick={() => setCreating(true)}
      >
        New project
      </Button>
    );
  return (
    <section
      className="rumo-projects-server"
      {...(named ? { 'aria-labelledby': headingId } : { 'aria-label': 'Projects' })}
    >
      {named ? (
        <div className="rumo-settings-server-head">
          <HardDrives size={ICON} weight="bold" aria-hidden="true" />
          <h2 id={headingId}>{server.name}</h2>
          {add === null ? null : <span className="rumo-settings-section-action">{add}</span>}
        </div>
      ) : (
        add
      )}
      {data === null ? (
        <Unavailable icon={CloudSlash}>{PROJECTS_NOT_OFFERED}</Unavailable>
      ) : (
        <>
          <ProjectsBody
            server={server}
            headingId={headingId}
            data={data}
            focusNew={() => newButton.current?.focus()}
          />
          <NewProjectDialog
            opened={creating}
            onClose={() => setCreating(false)}
            create={(id, name, icon) => data.actions.create({ id, name, icon })}
          />
        </>
      )}
    </section>
  );
}

export function ProjectsPanel(): ReactNode {
  const { viewed } = useServers();
  const several = viewed.length > 1;
  return (
    <div className="rumo-settings-block">
      {viewed.map((server) => (
        <ServerScope key={server.id} server={server}>
          <ServerProjects server={server} named={several} />
        </ServerScope>
      ))}
    </div>
  );
}
