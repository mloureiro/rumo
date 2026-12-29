import { Fragment, useState, type ReactNode } from 'react';

import { FolderSimple } from '../../components/icons.js';
import {
  DetailPill,
  LoadFailed,
  LoadingShape,
  SaveMark,
  useFailure,
  useSaveMarks,
} from '../../components/index.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import {
  MoveDirectoryConfirm,
  RUNNING_IN_FOLDER,
  useMoveDirectory,
  type ProjectEntry,
} from '../../projects/index.js';
import { notOffered } from '../../servers/index.js';
import { useNow } from '../../time/clock.js';
import { agoText, parseTime } from '../../time/format.js';
import { DirectoryCopyCell, DirectoryPathCell } from './DirectoryPath.js';
import { useMachineDirectories, type MachineDirectory } from './machine-detail-data.js';
import { SettingsTable } from './SettingsTable.js';

export const NO_DIRECTORIES = 'This machine reports no directories yet.';
export const NO_DIRECTORIES_WHY =
  'No task can be pinned to it and no feed can run on it until it lists a folder.';
export const DIRECTORIES_FAILED = 'The directories could not be loaded.';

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
        icon={(value) => (
          <EntityGlyph
            value={projects.find((project) => project.id === value)?.icon ?? null}
            fallback={<FolderSimple size={ICON} weight="bold" aria-hidden="true" />}
          />
        )}
        onPick={(value) => props.onPick(directory, value)}
      />
      <SaveMark marks={marks} name={name} />
    </div>
  );
}

export function MachineDirectoriesSection(props: {
  readonly machine: string;
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly revoked: boolean;
}): ReactNode {
  const { machine, projects, revoked } = props;
  const now = useNow();
  const { offered, showLastUsed, directories, failed, retry } = useMachineDirectories(machine);
  const move = useMoveDirectory();
  const marks = useSaveMarks();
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
    <section
      className="rumo-settings-section rumo-settings-card"
      aria-labelledby="rumo-machine-directories"
    >
      <div className="rumo-settings-section-head">
        <h2 id="rumo-machine-directories">Directories</h2>
        {directories === undefined || directories.length === 0 ? null : (
          <span className="rumo-settings-count-text">{directories.length}</span>
        )}
      </div>
      {!offered ? <p className="rumo-settings-note">{notOffered('directories')}</p> : null}
      {offered && !revoked ? (
        <p className="rumo-settings-note rumo-dir-help">
          The folders this machine reports. A task runs here when its “Runs on” names this machine
          and one of these folders; the folder’s project decides which board shows it.
        </p>
      ) : null}
      {failed ? <LoadFailed onRetry={retry}>{DIRECTORIES_FAILED}</LoadFailed> : null}
      {offered && directories === undefined && !failed ? <LoadingShape shape="rows" /> : null}
      {directories?.length === 0 && revoked ? (
        <p className="rumo-settings-note">{NO_DIRECTORIES}</p>
      ) : null}
      {directories?.length === 0 && !revoked ? (
        <div className="rumo-settings-empty">
          <p>{NO_DIRECTORIES}</p>
          <p className="rumo-settings-note">{NO_DIRECTORIES_WHY}</p>
          <p className="rumo-settings-note">
            Declare one on this machine: run <code>rumo dirs add</code> in the folder, or, on the
            Mac running Rumo Server, choose Folders… in its menu-bar menu.
          </p>
        </div>
      ) : null}
      {directories === undefined || directories.length === 0 ? null : (
        <SettingsTable
          label="Directories"
          columns={[
            { label: 'Path' },
            { label: 'Repository' },
            ...(projects === undefined ? [] : [{ label: 'Project' }]),
            ...(showLastUsed ? [{ label: 'Last used' }] : []),
            { label: 'Copy', hidden: true },
          ]}
        >
          {directories.map((directory) => {
            const used = parseTime(directory.lastUsedAt);
            return (
              <Fragment key={directory.id}>
                <tr>
                  <DirectoryPathCell path={directory.path} />
                  <td
                    className="rumo-dir-repo"
                    data-label="Repository"
                    data-empty={directory.repo === null ? '' : undefined}
                  >
                    {directory.repo ?? <span aria-label="No repository">—</span>}
                  </td>
                  {projects === undefined ? null : (
                    <td data-label="Project" data-align="center">
                      <ProjectCell
                        directory={directory}
                        projects={projects}
                        marks={marks}
                        onPick={(target, projectId) => pick(target, projectId)}
                      />
                    </td>
                  )}
                  {showLastUsed ? (
                    <td
                      className="rumo-dir-used"
                      data-label="Last used"
                      data-empty={used === null ? '' : undefined}
                    >
                      {used === null ? 'Never' : agoText(used, now)}
                    </td>
                  ) : null}
                  <DirectoryCopyCell path={directory.path} />
                </tr>
                {blocked?.key === directory.id ? (
                  <tr className="rumo-dir-note">
                    <td colSpan={5} role="alert">
                      {blocked.sentence}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </SettingsTable>
      )}
      <MoveDirectoryConfirm
        opened={asking !== null}
        path={asking?.directory.path ?? ''}
        projectLabel={asking === null ? '' : labelOf(asking.projectId)}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking === null) return;
          pick(asking.directory, asking.projectId, true);
          setAsking(null);
        }}
      />
    </section>
  );
}
