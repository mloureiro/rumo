import { Button } from '@mantine/core';
import { useMemo, useState, type ReactNode } from 'react';

import { Archive, CloudSlash, HardDrives, Plus } from '../../components/icons.js';
import { useSaveMarks } from '../../components/save-marks.js';
import { usePage } from '../../pages/index.js';
import {
  DEFAULT_PROJECT_LABEL,
  NewProjectDialog,
  newProjectId,
  useProjects,
  type ProjectEntry,
  type ProjectsData,
} from '../../projects/index.js';
import { countByProject } from '../../projects/project-counts.js';
import { notOffered, ServerScope, useServers, type ServerEntry } from '../../servers/index.js';
import { useTaskList } from '../board/board-data.js';
import { ProjectDeleteDialog, type DeleteRequest } from './ProjectDeleteDialog.js';
import { ArchivedProjectRow, ProjectRenameForm, ProjectRow } from './ProjectRows.js';
import { LoadFailed, Unavailable } from './settings-parts.js';

export const PROJECTS_LEAD =
  'Archived projects leave the project pill and the New task form; their tasks stay where they are.';
export const PROJECTS_FAILED = 'The projects could not be loaded.';
export const PROJECTS_NOT_OFFERED = `${notOffered('projects')} Update the server to manage them here.`;
export const CHECK_FAILED = 'The project could not be checked. Try again.';

const ICON = 'var(--rumo-icon-md)';

const attempt = (run: () => Promise<void>) => async (): Promise<boolean> => {
  try {
    await run();
    return true;
  } catch {
    return false;
  }
};

function ProjectsBody(props: {
  readonly server: ServerEntry;
  readonly headingId: string;
  readonly data: ProjectsData;
}): ReactNode {
  const { server, headingId, data } = props;
  const { projects, actions } = data;
  const { tasks } = useTaskList();
  const marks = useSaveMarks();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeleteRequest | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [checkFailed, setCheckFailed] = useState<string | null>(null);
  const counts = useMemo(() => countByProject(tasks.data), [tasks.data]);

  if (projects === undefined) {
    return data.failed ? (
      <LoadFailed onRetry={data.retry}>{PROJECTS_FAILED}</LoadFailed>
    ) : (
      <div className="rumo-settings-skeleton" aria-hidden="true" />
    );
  }

  const live = projects.filter((project) => !project.archived);
  const archived = projects.filter((project) => project.archived);
  const defaultLabel =
    projects.find((project) => project.isDefault)?.label ?? DEFAULT_PROJECT_LABEL;
  const failureOf = (project: ProjectEntry): string | null =>
    checkFailed === project.id ? CHECK_FAILED : null;

  const askDelete = async (project: ProjectEntry): Promise<void> => {
    setChecking(project.id);
    setCheckFailed(null);
    try {
      setDeleting({ project, hasTasks: await actions.inUse(project.id) });
    } catch {
      setCheckFailed(project.id);
    } finally {
      setChecking(null);
    }
  };

  const rename = async (project: ProjectEntry, name: string): Promise<void> => {
    const outcome: { saved: boolean } = { saved: false };
    await marks.apply(`name:${project.id}`, async () => {
      outcome.saved = await attempt(() => actions.rename(project.id, name))();
      return outcome.saved;
    });
    if (outcome.saved) setRenaming(null);
  };

  const apply = (key: string, run: () => Promise<void>): void =>
    void marks.apply(key, attempt(run));

  return (
    <>
      {live.length === 0 ? null : (
        <ul
          className="rumo-settings-rows rumo-project-list"
          aria-label={`Projects of ${server.name}`}
        >
          {live.map((project) =>
            renaming === project.id ? (
              <ProjectRenameForm
                key={project.id}
                project={project}
                marks={marks}
                onSave={(name) => void rename(project, name)}
                onCancel={() => setRenaming(null)}
              />
            ) : (
              <ProjectRow
                key={project.id}
                project={project}
                count={counts.get(project.id)}
                marks={marks}
                checking={checking === project.id}
                checkFailed={failureOf(project)}
                onIcon={(icon) =>
                  apply(`icon:${project.id}`, () => actions.setIcon(project.id, icon))
                }
                onRename={() => setRenaming(project.id)}
                onArchive={() => apply(`archive:${project.id}`, () => actions.archive(project.id))}
                onDelete={() => void askDelete(project)}
              />
            ),
          )}
        </ul>
      )}
      {archived.length === 0 ? null : (
        <section className="rumo-settings-section" aria-labelledby={`${headingId}-archived`}>
          <div className="rumo-settings-section-head">
            <Archive size={ICON} weight="bold" aria-hidden="true" />
            <h2 id={`${headingId}-archived`}>Archived</h2>
            <span className="rumo-settings-count-text">{archived.length}</span>
          </div>
          <ul
            className="rumo-settings-rows rumo-project-list"
            aria-label={`Archived projects of ${server.name}`}
          >
            {archived.map((project) => (
              <ArchivedProjectRow
                key={project.id}
                project={project}
                marks={marks}
                checking={checking === project.id}
                checkFailed={failureOf(project)}
                onUnarchive={() =>
                  apply(`archive:${project.id}`, () => actions.unarchive(project.id))
                }
                onDelete={() => void askDelete(project)}
              />
            ))}
          </ul>
        </section>
      )}
      <ProjectDeleteDialog
        request={deleting}
        defaultLabel={defaultLabel}
        remove={(then) =>
          deleting === null ? Promise.resolve() : actions.remove(deleting.project.id, then)
        }
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

function ServerProjects(props: {
  readonly server: ServerEntry;
  readonly named: boolean;
}): ReactNode {
  const { server, named } = props;
  const page = usePage();
  const data = useProjects();
  const [creating, setCreating] = useState(false);
  if (page === null) return null;
  const headingId = `rumo-projects-${server.id}`;
  const add =
    data === null ? null : (
      <Button
        variant="default"
        color="var(--rumo-accent-text)"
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
        <div className="rumo-settings-section-head">
          <HardDrives size={ICON} weight="bold" aria-hidden="true" />
          <h2 id={headingId}>{server.name}</h2>
          {add === null ? null : <span className="rumo-settings-section-action">{add}</span>}
        </div>
      ) : (
        <div className="rumo-settings-lead">
          <p>{PROJECTS_LEAD}</p>
          {add}
        </div>
      )}
      {data === null ? (
        <Unavailable icon={CloudSlash}>{PROJECTS_NOT_OFFERED}</Unavailable>
      ) : (
        <>
          <ProjectsBody server={server} headingId={headingId} data={data} />
          <NewProjectDialog
            opened={creating}
            onClose={() => setCreating(false)}
            create={(name, icon) => data.actions.create({ id: newProjectId(), name, icon })}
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
      {several ? <p className="rumo-settings-note">{PROJECTS_LEAD}</p> : null}
      {viewed.map((server) => (
        <ServerScope key={server.id} server={server}>
          <ServerProjects server={server} named={several} />
        </ServerScope>
      ))}
    </div>
  );
}
