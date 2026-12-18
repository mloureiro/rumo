import { Button, Modal } from '@mantine/core';
import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { ArrowRight, FolderOpen, FolderSimple } from '../../components/icons.js';
import {
  DetailPill,
  LoadFailed,
  SaveMark,
  useFailure,
  useSaveMarks,
} from '../../components/index.js';
import { PROJECTS_BASE, type ProjectEntry } from '../../projects/index.js';
import { notOffered } from '../../servers/index.js';
import {
  useMachineDirectories,
  useMoveDirectory,
  type MachineDirectory,
} from './machine-detail-data.js';

export const NO_DIRECTORIES = 'This machine reports no directories yet.';
export const NO_DIRECTORIES_WHY =
  'No task can be pinned to it and no feed can run on it until it lists a folder.';
export const NO_DIRECTORIES_ADD = 'Add one from its project in Settings › Projects.';
export const DIRECTORIES_FAILED = 'The directories could not be loaded.';
export const RUNNING_IN_FOLDER = 'A task in this folder is running. Move it when the task ends.';

const ICON = 'var(--rumo-icon-md)';

interface Asking {
  readonly directory: MachineDirectory;
  readonly projectId: string;
}

function ProjectCell(props: {
  readonly directory: MachineDirectory;
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly onPick: (directory: MachineDirectory, projectId: string) => void;
  readonly marks: ReturnType<typeof useSaveMarks>;
}): ReactNode {
  const { directory, projects, marks } = props;
  if (projects === undefined) return null;
  const options = projects
    .filter((project) => !project.archived || project.id === directory.projectId)
    .map((project) => ({ value: project.id, label: project.label }));
  const name = `directory-${directory.id}`;
  return (
    <div className="rumo-dir-project">
      <DetailPill
        label={`Project of ${directory.path}`}
        value={directory.projectId}
        options={options}
        saving={marks.saving === name}
        icon={() => <FolderSimple size={ICON} weight="bold" aria-hidden="true" />}
        onPick={(value) => props.onPick(directory, value)}
      />
      <SaveMark marks={marks} name={name} />
    </div>
  );
}

export function MachineDirectoriesSection(props: {
  readonly machine: string;
  readonly projects: readonly ProjectEntry[] | undefined;
}): ReactNode {
  const { machine, projects } = props;
  const { offered, directories, failed, retry } = useMachineDirectories(machine);
  const move = useMoveDirectory();
  const marks = useSaveMarks({ toast: true });
  const [asking, setAsking] = useState<Asking | null>(null);
  const { failure: blocked, report, clear } = useFailure<string>();

  const pick = (directory: MachineDirectory, projectId: string, withUsers = false): void => {
    clear();
    void marks.apply(`directory-${directory.id}`, async () => {
      const outcome = await move(directory.id, projectId, withUsers);
      if (outcome === 'in-use') {
        setAsking({ directory, projectId });
        return null;
      }
      if (outcome === 'running') {
        report(RUNNING_IN_FOLDER, directory.id);
        return null;
      }
      return outcome === 'moved';
    });
  };

  const labelOf = (id: string): string =>
    projects?.find((project) => project.id === id)?.label ?? 'that project';

  return (
    <section className="rumo-settings-section" aria-labelledby="rumo-machine-directories">
      <div className="rumo-settings-section-head">
        <FolderOpen size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-machine-directories">Directories</h2>
        {directories === undefined || directories.length === 0 ? null : (
          <span className="rumo-settings-count-text">{directories.length}</span>
        )}
      </div>
      {!offered ? <p className="rumo-settings-note">{notOffered('directories')}</p> : null}
      {offered ? (
        <p className="rumo-settings-note rumo-dir-help">
          The folders this machine reports. A task runs here when its “Runs on” names this machine
          and one of these folders; the folder’s project decides which board shows it.
        </p>
      ) : null}
      {failed ? <LoadFailed onRetry={retry}>{DIRECTORIES_FAILED}</LoadFailed> : null}
      {offered && directories === undefined && !failed ? (
        <div className="rumo-settings-skeleton" aria-hidden="true" />
      ) : null}
      {directories?.length === 0 ? (
        <div className="rumo-settings-empty">
          <p>{NO_DIRECTORIES}</p>
          <p className="rumo-settings-note">
            {NO_DIRECTORIES_WHY} <Link to={PROJECTS_BASE}>{NO_DIRECTORIES_ADD}</Link>
          </p>
        </div>
      ) : null}
      {directories === undefined || directories.length === 0 ? null : (
        <table className="rumo-dir-table">
          <thead>
            <tr>
              <th scope="col">Path</th>
              <th scope="col">Repository</th>
              {projects === undefined ? null : <th scope="col">Project</th>}
            </tr>
          </thead>
          <tbody>
            {directories.map((directory) => (
              <Fragment key={directory.id}>
                <tr>
                  <td className="rumo-dir-path">{directory.path}</td>
                  <td className="rumo-dir-repo">
                    {directory.repo ?? <span aria-label="No repository">—</span>}
                  </td>
                  {projects === undefined ? null : (
                    <td>
                      <ProjectCell
                        directory={directory}
                        projects={projects}
                        marks={marks}
                        onPick={(target, projectId) => pick(target, projectId)}
                      />
                    </td>
                  )}
                </tr>
                {blocked?.key === directory.id ? (
                  <tr className="rumo-dir-note">
                    <td colSpan={3} role="alert">
                      {blocked.sentence}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      <Modal
        opened={asking !== null}
        onClose={() => setAsking(null)}
        title={
          asking === null ? '' : `Move ${asking.directory.path} to ${labelOf(asking.projectId)}?`
        }
        centered
      >
        <p className="rumo-confirm">Tasks and schedules that use this folder move with it.</p>
        <div className="rumo-confirm-actions">
          <Button
            variant="subtle"
            color="var(--rumo-text)"
            data-autofocus
            onClick={() => setAsking(null)}
          >
            Cancel
          </Button>
          <Button
            variant="default"
            color="var(--rumo-accent-text)"
            leftSection={<ArrowRight size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => {
              if (asking === null) return;
              pick(asking.directory, asking.projectId, true);
              setAsking(null);
            }}
          >
            Move with them
          </Button>
        </div>
      </Modal>
    </section>
  );
}
