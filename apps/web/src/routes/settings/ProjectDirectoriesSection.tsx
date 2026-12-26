import { Button, Combobox, VisuallyHidden, useCombobox } from '@mantine/core';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import { GroupHeader } from '../../components/runs-on/index.js';
import { typeaheadMatch } from '../../components/runs-on/runs-on-model.js';
import { usePhone } from '../../components/layout-tier.js';
import {
  Desktop,
  FolderOpen,
  FolderSimple,
  Plus,
  WarningCircle,
  WifiSlash,
} from '../../components/icons.js';
import {
  FormFailure,
  LoadFailed,
  LoadingShape,
  failureSentence,
  useFailure,
} from '../../components/index.js';
import { LookBadge } from '../../components/LookBadge.js';
import { CLI_LOOKS, type PresentMachine } from '../../components/machines/index.js';
import type { DeclaredDirectory } from '../../projects/declared-directories.js';
import {
  FOLDER_NOT_ADDED,
  MoveDirectoryConfirm,
  RUNNING_IN_FOLDER,
  useMoveDirectory,
  type ProjectEntry,
} from '../../projects/index.js';
import { notOffered } from '../../servers/index.js';
import { agoText, parseTime } from '../../time/format.js';
import type { CandidateGroup, ProjectDirectoryData } from './project-detail-data.js';
import { MACHINES_BASE } from './settings-sections.js';

export const PROJECT_DIRECTORIES_FAILED = 'The directories could not be loaded.';
export const NO_MACHINE = 'Connect a machine first.';
export const GROUP_FAILED = 'Its directories could not be loaded.';
export const noDirectoryYet = (project: string): string =>
  `No directory yet. New tasks in ${project} are blocked until it has one.`;

const DECLARE_HOW = (
  <>
    run <code>rumo dirs add</code> in that folder, or choose Folders… in the Rumo Server menu-bar
    menu on the server&rsquo;s Mac.
  </>
);

const ICON = 'var(--rumo-icon-md)';
const TYPEAHEAD_RESET_MS = 800;

type Line = 'running' | 'failed';

function MachineCell(props: {
  readonly machine: string;
  readonly present: PresentMachine | undefined;
}): ReactNode {
  const offline = props.present?.online === false;
  return (
    <span className="rumo-dir-machine">
      {offline ? (
        <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
      ) : (
        <Desktop size={ICON} weight="bold" aria-hidden="true" />
      )}
      <span>
        {props.machine}
        {offline ? (
          <>
            {' '}
            <span className="rumo-dir-offline">Offline</span>
          </>
        ) : null}
        {props.present?.machine.clientStatus === 'incompatible' ? (
          <>
            {' '}
            <LookBadge look={CLI_LOOKS.incompatible} />
          </>
        ) : null}
      </span>
    </span>
  );
}

function DirectoryRow(props: {
  readonly directory: DeclaredDirectory;
  readonly present: PresentMachine | undefined;
  readonly now: number;
  readonly showLastUsed: boolean;
}): ReactNode {
  const { directory, now } = props;
  const used = parseTime(directory.lastUsedAt);
  return (
    <tr>
      <td>
        <MachineCell machine={directory.machine} present={props.present} />
      </td>
      <td className="rumo-dir-path">{directory.path}</td>
      <td className="rumo-dir-repo" data-empty={directory.repo === null ? '' : undefined}>
        {directory.repo ?? <span aria-label="No repository">—</span>}
      </td>
      {props.showLastUsed ? (
        <td className="rumo-dir-used">{used === null ? 'Never' : agoText(used, now)}</td>
      ) : null}
    </tr>
  );
}

function ownerOf(
  folder: DeclaredDirectory,
  projects: readonly ProjectEntry[] | undefined,
): string | null {
  const owner = projects?.find((entry) => entry.id === folder.projectId);
  if (owner === undefined) return null;
  return owner.archived ? `In ${owner.label} (archived)` : `In ${owner.label}`;
}

function CandidateOption(props: {
  readonly folder: DeclaredDirectory;
  readonly projects: readonly ProjectEntry[] | undefined;
}): ReactNode {
  const { folder } = props;
  const owner = ownerOf(folder, props.projects);
  return (
    <Combobox.Option value={folder.id} className="rumo-runs-on-option rumo-add-dir-option">
      <span className="rumo-add-dir-path">{folder.path}</span>
      <span className="rumo-runs-on-description rumo-add-dir-owner">
        <FolderSimple size={ICON} weight="bold" aria-hidden="true" />
        <span>
          {owner}
          {owner !== null && folder.repo !== null ? ' · ' : null}
          {folder.repo}
        </span>
      </span>
    </Combobox.Option>
  );
}

function CandidateList(props: {
  readonly groups: readonly CandidateGroup[];
  readonly machines: readonly PresentMachine[];
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly now: number;
}): ReactNode {
  return props.groups.map((group) => {
    const present = props.machines.find((entry) => entry.machine.name === group.machine);
    return (
      <Combobox.Group
        key={group.machine}
        label={
          <GroupHeader
            machine={group.machine}
            online={present?.online ?? null}
            lastSeenAt={present?.lastSeenAt ?? null}
            now={props.now}
          />
        }
        classNames={{ groupLabel: 'rumo-runs-on-group-label' }}
      >
        {group.failed ? (
          <p className="rumo-runs-on-row-note" role="presentation">
            {GROUP_FAILED}
          </p>
        ) : (
          group.folders.map((folder) => (
            <CandidateOption key={folder.id} folder={folder} projects={props.projects} />
          ))
        )}
      </Combobox.Group>
    );
  });
}

export function ProjectDirectoriesSection(props: {
  readonly projectId: string;
  readonly project: string;
  readonly data: ProjectDirectoryData;
  readonly machines: readonly PresentMachine[];
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly now: number;
}): ReactNode {
  const { data, machines, now, projectId } = props;
  const phone = usePhone();
  const listId = useId();
  const move = useMoveDirectory();
  const { failure: line, note, clear } = useFailure<Line>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<DeclaredDirectory | null>(null);
  const [announced, setAnnounced] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const typed = useRef({ text: '', at: 0 });
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [busy, asking]);

  const { directories, candidates } = data;
  const offered = candidates.flatMap((group) => group.folders);
  const declaredAnywhere = (directories?.length ?? 0) + offered.length;
  const loading = data.offered && directories === undefined && !data.failed;
  const noMachine = machines.length === 0;
  const canAdd = data.offered && !loading && !noMachine && offered.length > 0;
  const showNote = data.offered && !loading && !noMachine && offered.length === 0 && !data.failed;

  const apply = async (folder: DeclaredDirectory, withUsers: boolean): Promise<void> => {
    clear();
    setBusy(true);
    const outcome = await move(folder.id, projectId, withUsers);
    setBusy(false);
    if (outcome === 'in-use') {
      setAsking(folder);
      return;
    }
    refocus.current = true;
    if (outcome === 'moved') setAnnounced(`${folder.path} added to ${props.project}.`);
    if (outcome === 'running') note(RUNNING_IN_FOLDER, 'running');
    if (typeof outcome === 'object') {
      note(failureSentence(FOLDER_NOT_ADDED, outcome.failed), 'failed');
    }
  };

  const typeahead = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!combobox.dropdownOpened || event.key.length !== 1 || event.ctrlKey || event.metaKey)
      return;
    const entry = typed.current;
    const at = Date.now();
    if (entry.text === '' && event.key === ' ') return;
    entry.text = at - entry.at > TYPEAHEAD_RESET_MS ? event.key : `${entry.text}${event.key}`;
    entry.at = at;
    const index = typeaheadMatch(
      offered.map((folder) => folder.path),
      entry.text,
    );
    if (index === null) return;
    event.preventDefault();
    combobox.selectOption(index);
  };

  const failedLine =
    line?.key === 'failed' ? (
      <span className="rumo-add-dir-failed" role="alert">
        <WarningCircle size={ICON} weight="fill" aria-hidden="true" />
        {line.sentence}
      </span>
    ) : null;

  return (
    <section
      className="rumo-settings-section rumo-settings-card"
      aria-labelledby="rumo-project-directories"
    >
      <div className="rumo-settings-section-head">
        <FolderOpen size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-project-directories">Directories</h2>
        {directories === undefined || directories.length === 0 ? null : (
          <span className="rumo-settings-count-text">{directories.length}</span>
        )}
        {phone ? null : failedLine}
        <span className="rumo-settings-section-action">
          <Combobox
            store={combobox}
            width={phone ? 'calc(100vw - 32px)' : 'max-content'}
            position="bottom-end"
            onOptionSubmit={(id) => {
              combobox.closeDropdown();
              const folder = offered.find((candidate) => candidate.id === id);
              if (folder !== undefined) void apply(folder, false);
            }}
          >
            <Combobox.Target withAriaAttributes={false}>
              <Button
                ref={button}
                variant="default"
                color="var(--rumo-accent-text)"
                leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
                aria-haspopup="listbox"
                aria-expanded={combobox.dropdownOpened}
                aria-controls={listId}
                data-mantine-stop-propagation={combobox.dropdownOpened ? 'true' : undefined}
                disabled={!canAdd || busy}
                loading={busy}
                onClick={() => combobox.toggleDropdown()}
                onKeyDown={typeahead}
              >
                Add directory
              </Button>
            </Combobox.Target>
            <Combobox.Dropdown className="rumo-runs-on-menu rumo-add-dir-menu">
              <Combobox.Options id={listId} aria-label="Add directory">
                <CandidateList
                  groups={candidates}
                  machines={machines}
                  projects={props.projects}
                  now={now}
                />
              </Combobox.Options>
              <div className="rumo-runs-on-rule" />
              <p className="rumo-runs-on-note">
                Not listed? Declare it on its machine: {DECLARE_HOW}
              </p>
            </Combobox.Dropdown>
          </Combobox>
        </span>
      </div>
      {phone ? failedLine : null}
      <FormFailure reason={line?.key === 'running' ? line.sentence : null} />
      <VisuallyHidden role="status">{announced}</VisuallyHidden>
      {!data.offered ? <p className="rumo-settings-note">{notOffered('directories')}</p> : null}
      {data.failed ? (
        <LoadFailed onRetry={data.retry}>{PROJECT_DIRECTORIES_FAILED}</LoadFailed>
      ) : null}
      {loading ? <LoadingShape shape="rows" /> : null}
      {!data.failed && directories?.length === 0 ? (
        <div className="rumo-settings-empty">
          <p>{noDirectoryYet(props.project)}</p>
        </div>
      ) : null}
      {directories !== undefined && directories.length > 0 ? (
        <table className="rumo-dir-table rumo-project-dir-table">
          <thead>
            <tr>
              <th scope="col">Machine</th>
              <th scope="col">Path</th>
              <th scope="col">Repository</th>
              {data.showLastUsed ? <th scope="col">Last used</th> : null}
            </tr>
          </thead>
          <tbody>
            {directories.map((directory) => (
              <DirectoryRow
                key={directory.id}
                directory={directory}
                present={machines.find((entry) => entry.machine.name === directory.machine)}
                now={now}
                showLastUsed={data.showLastUsed}
              />
            ))}
          </tbody>
        </table>
      ) : null}
      {noMachine && data.offered && !loading ? (
        <p className="rumo-settings-note">
          <Link to={MACHINES_BASE}>{NO_MACHINE}</Link>
        </p>
      ) : null}
      {showNote && declaredAnywhere === 0 ? (
        <p className="rumo-settings-note">
          No machine has declared a folder yet. To add one, declare it on the machine that holds it:{' '}
          {DECLARE_HOW} It then shows under Add directory.
        </p>
      ) : null}
      {showNote && declaredAnywhere > 0 ? (
        <p className="rumo-settings-note">
          Every folder your machines declared is in {props.project}. To add another, declare it on
          its machine: {DECLARE_HOW}
        </p>
      ) : null}
      <MoveDirectoryConfirm
        opened={asking !== null}
        path={asking?.path ?? ''}
        projectLabel={props.project}
        onCancel={() => {
          setAsking(null);
          refocus.current = true;
        }}
        onConfirm={() => {
          if (asking === null) return;
          const folder = asking;
          setAsking(null);
          void apply(folder, true);
        }}
      />
    </section>
  );
}
