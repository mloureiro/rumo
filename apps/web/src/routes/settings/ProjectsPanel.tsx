import { Button } from '@mantine/core';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { Archive, CloudSlash, HardDrives, Plus } from '../../components/icons.js';
import { LoadFailed, failureSentence } from '../../components/index.js';
import { useSaveMarks } from '../../components/save-marks.js';
import { useKeys } from '../../keys/index.js';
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
import { useTaskList } from '../../tasks/task-list.js';
import { useProjectDirectoryCounts } from '../../projects/declared-directories.js';
import { ProjectDeleteDialog, type DeleteRequest } from './ProjectDeleteDialog.js';
import { ArchivedProjectRow, ProjectRenameForm, ProjectRow } from './ProjectRows.js';
import { Unavailable } from './settings-parts.js';

export const PROJECTS_LEAD =
  'Archived projects leave the project pill and the New task form; their tasks stay where they are.';
const CHECK_LEAD = 'The project could not be checked.';
export const PROJECTS_FAILED = 'The projects could not be loaded.';
export const PROJECTS_NOT_OFFERED = `${notOffered('projects')} Update the server to manage them here.`;
export const unlockToManage = (server: string): string =>
  `Unlock ${server} to manage its projects.`;

const ICON = 'var(--rumo-icon-md)';
const NEW_PROJECT = 'new-project';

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
  readonly focusNew: () => void;
}): ReactNode {
  const { server, headingId, data, focusNew } = props;
  const { projects, actions } = data;
  const { tasks } = useTaskList();
  const marks = useSaveMarks();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DeleteRequest | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const scope = useRef<HTMLDivElement>(null);
  const inFlight = useRef(new Set<string>());
  const removed = useRef(false);
  const counts = useMemo(() => countByProject(tasks.data), [tasks.data]);
  const directoryCounts = useProjectDirectoryCounts();
  const directoriesOf = (id: string): number | undefined =>
    directoryCounts === undefined ? undefined : (directoryCounts.get(id) ?? 0);

  useEffect(() => {
    if (focus === null) return;
    if (focus === NEW_PROJECT) {
      focusNew();
      setFocus(null);
      return;
    }
    const holder = scope.current?.querySelector<HTMLElement>(`[data-focus="${focus}"]`);
    const target = holder?.matches('button') ? holder : holder?.querySelector('button');
    if (target === null || target === undefined) return;
    target.focus();
    if (document.activeElement === target) setFocus(null);
  });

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

  const askDelete = async (project: ProjectEntry): Promise<void> => {
    setChecking(project.id);
    await marks.apply(`check:${project.id}`, async () => {
      try {
        setDeleting({ project, hasTasks: await actions.inUse(project.id) });
        return null;
      } catch (cause) {
        setFocus(`delete:${project.id}`);
        return { failed: failureSentence(CHECK_LEAD, cause) };
      }
    });
    setChecking(null);
  };

  const rename = async (project: ProjectEntry, name: string): Promise<void> => {
    const outcome: { saved: boolean } = { saved: false };
    await marks.apply(`name:${project.id}`, async () => {
      outcome.saved = await attempt(() => actions.rename(project.id, name))();
      return outcome.saved;
    });
    if (outcome.saved) {
      setRenaming(null);
      setFocus(`rename:${project.id}`);
    }
  };

  const cancelRename = (project: ProjectEntry): void => {
    marks.clear(`name:${project.id}`);
    setRenaming(null);
    setFocus(`rename:${project.id}`);
  };

  const apply = (key: string, run: () => Promise<void>, saved: string, failed: string): void => {
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    void marks
      .apply(key, async () => {
        const ok = await attempt(run)();
        setFocus(ok ? saved : failed);
        return ok;
      })
      .finally(() => inFlight.current.delete(key));
  };

  const focusAfterDelete = (project: ProjectEntry): string => {
    const list = project.archived ? archived : live;
    const at = list.findIndex((candidate) => candidate.id === project.id);
    const neighbour = list[at + 1] ?? list[at - 1];
    if (neighbour === undefined) return NEW_PROJECT;
    return `${project.archived ? 'delete' : 'glyph'}:${neighbour.id}`;
  };

  return (
    <div ref={scope} className="rumo-projects-body">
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
                onCancel={() => cancelRename(project)}
              />
            ) : (
              <ProjectRow
                key={project.id}
                project={project}
                count={counts.get(project.id)}
                directories={directoriesOf(project.id)}
                marks={marks}
                checking={checking === project.id}
                archiving={marks.saving === `archive:${project.id}`}
                onIcon={(icon) =>
                  apply(
                    `icon:${project.id}`,
                    () => actions.setIcon(project.id, icon),
                    `glyph:${project.id}`,
                    `glyph:${project.id}`,
                  )
                }
                onRename={() => setRenaming(project.id)}
                onArchive={() =>
                  apply(
                    `archive:${project.id}`,
                    () => actions.archive(project.id),
                    `unarchive:${project.id}`,
                    `archive:${project.id}`,
                  )
                }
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
                unarchiving={marks.saving === `archive:${project.id}`}
                directories={directoriesOf(project.id)}
                onUnarchive={() =>
                  apply(
                    `archive:${project.id}`,
                    () => actions.unarchive(project.id),
                    `archive:${project.id}`,
                    `unarchive:${project.id}`,
                  )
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
        remove={async (then) => {
          if (deleting === null) return;
          const { project } = deleting;
          await actions.remove(project.id, then);
          removed.current = true;
          setFocus(focusAfterDelete(project));
        }}
        onClose={() => {
          if (!removed.current && deleting !== null) setFocus(`delete:${deleting.project.id}`);
          removed.current = false;
          setDeleting(null);
        }}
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
        <div className="rumo-settings-section-head">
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
        color="var(--rumo-accent-text)"
        leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
        onClick={() => {
          // WebKit does not focus a clicked button, and the dialog returns focus to what had it.
          newButton.current?.focus();
          setCreating(true);
        }}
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
          <ProjectsBody
            server={server}
            headingId={headingId}
            data={data}
            focusNew={() => newButton.current?.focus()}
          />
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
