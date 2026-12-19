import { Button, NativeSelect, TextInput, type ComboboxStringGroupData } from '@mantine/core';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { messageOf } from '../../auth/messages.js';
import { FolderSimplePlus } from '../../components/icons.js';
import { LoadFailed, Notice, useFailure } from '../../components/index.js';
import type {
  DeclaredDirectories,
  DeclaredDirectory,
} from '../../projects/declared-directories.js';
import { newProjectId, type ProjectsData } from '../../projects/index.js';
import { RUNNING_IN_FOLDER } from '../settings/MachineDirectoriesSection.js';
import { useMoveDirectory } from '../settings/machine-detail-data.js';
import { MoveDirectoryConfirm } from '../settings/MoveDirectoryConfirm.js';
import { CodeBox } from '../settings/TokenShown.js';
import { WaitHint } from './SetupMachineStep.js';

const ICON = 'var(--rumo-icon-md)';

export const FOLDERS_FAILED = 'The folders could not be loaded.';
export const FOLDER_NOT_ADDED = 'The folder could not be added. Try again.';
const WHAT_A_PROJECT_IS =
  'A project is a folder the machine runs tasks in, usually a git repository.';

interface Asking {
  readonly folder: DeclaredDirectory;
  readonly projectId: string;
  readonly label: string;
}

function waitingText(machineNames: readonly string[]): string {
  const [only] = machineNames;
  return machineNames.length === 1 && only !== undefined
    ? `Waiting for a folder from ${only}…`
    : 'Waiting for a folder from your machines…';
}

function folderOptions(declared: DeclaredDirectories): {
  readonly data: ComboboxStringGroupData;
  readonly folders: readonly DeclaredDirectory[];
} {
  const withFolders = declared.machines.filter((entry) => (entry.directories?.length ?? 0) > 0);
  const folders = declared.directories;
  const placeholder = folders.length > 1 ? [{ value: '', label: 'Choose a folder' }] : [];
  if (withFolders.length >= 2) {
    return {
      folders,
      data: [
        ...placeholder,
        ...withFolders.map((entry) => ({
          group: entry.machine,
          items: (entry.directories ?? []).map((folder) => ({
            value: folder.id,
            label: folder.path,
          })),
        })),
      ],
    };
  }
  return {
    folders,
    data: [
      ...placeholder,
      ...folders.map((folder) => ({
        value: folder.id,
        label: `${folder.path} on ${folder.machine}`,
      })),
    ],
  };
}

function ProjectFormBody(props: {
  readonly projects: ProjectsData;
  readonly machineNames: readonly string[];
  readonly declared: DeclaredDirectories;
  readonly target: string | null;
  readonly onTarget: (id: string) => void;
}): ReactNode {
  const { projects, machineNames, declared, target } = props;
  const moveDirectory = useMoveDirectory();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState('');
  const [asking, setAsking] = useState<Asking | null>(null);
  const { failure, report, clear } = useFailure();
  const error = failure?.sentence ?? null;
  const [busy, setBusy] = useState(false);

  if (declared.failed) {
    return (
      <div className="rumo-setup-stack">
        <p>{WHAT_A_PROJECT_IS}</p>
        <LoadFailed onRetry={declared.retry}>{FOLDERS_FAILED}</LoadFailed>
        <div className="rumo-setup-actions">
          <Button
            variant="default"
            disabled
            leftSection={<FolderSimplePlus size={ICON} weight="bold" aria-hidden="true" />}
          >
            Add project
          </Button>
        </div>
      </div>
    );
  }

  if (!declared.settled) return null;

  if (declared.directories.length === 0) {
    return (
      <div className="rumo-setup-stack">
        <p>{WHAT_A_PROJECT_IS} Declare that folder on its machine first:</p>
        <ol className="rumo-setup-ways">
          <li>
            On the Mac that runs the server: menu-bar menu › Folders…, Add folder…, pick the folder.
          </li>
          <li>
            On another computer, open a terminal in the folder and run:
            <CodeBox value="rumo dirs add" copyLabel="Copy command" />
          </li>
        </ol>
        <div className="rumo-setup-actions">
          <WaitHint>{waitingText(machineNames)}</WaitHint>
        </div>
      </div>
    );
  }

  const { data, folders } = folderOptions(declared);
  const folderId = folders.some((folder) => folder.id === picked)
    ? picked
    : folders.length === 1
      ? (folders[0]?.id ?? '')
      : '';
  const folder = folders.find((candidate) => candidate.id === folderId);
  const ready = name.trim() !== '' && folder !== undefined && !busy;

  const moveInto = async (
    moved: DeclaredDirectory,
    projectId: string,
    label: string,
    withUsers: boolean,
  ): Promise<void> => {
    const outcome = await moveDirectory(moved.id, projectId, withUsers);
    if (outcome === 'in-use') setAsking({ folder: moved, projectId, label });
    if (outcome === 'running') report(RUNNING_IN_FOLDER);
    if (outcome === 'failed') report(FOLDER_NOT_ADDED);
  };

  const guarded = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    clear();
    try {
      await work();
    } catch (cause) {
      report(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const submit = (chosen: DeclaredDirectory): Promise<void> =>
    guarded(async () => {
      let id = target;
      if (id === null) {
        const fresh = projects.projects?.find(
          (project) => project.isDefault && !project.archived && project.name === null,
        );
        id = fresh?.id ?? newProjectId();
        if (fresh === undefined) {
          await projects.actions.create({ id, name: name.trim(), icon: null });
        } else {
          await projects.actions.rename(id, name.trim());
        }
        props.onTarget(id);
      }
      if (chosen.projectId !== id) await moveInto(chosen, id, name.trim(), false);
    });

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (ready && folder !== undefined) void submit(folder);
  };

  return (
    <form onSubmit={onSubmit} aria-label="Add project">
      <p>{WHAT_A_PROJECT_IS}</p>
      <div className="rumo-setup-fields">
        <TextInput
          label="Project name"
          value={name}
          onChange={(event) => {
            setName(event.currentTarget.value);
            clear();
          }}
        />
        <NativeSelect
          label="Folder"
          classNames={{ input: 'rumo-setup-path' }}
          value={folderId}
          data={data}
          onChange={(event) => {
            setPicked(event.currentTarget.value);
            clear();
          }}
        />
      </div>
      <p className="rumo-setup-help">
        Not listed? Declare it on its machine: run <code>rumo dirs add</code> in the folder, or use
        Folders… in the Rumo Server menu-bar menu.
      </p>
      {error === null ? null : <Notice tone="danger">{error}</Notice>}
      <div className="rumo-setup-actions">
        <Button
          type="submit"
          variant="default"
          disabled={!ready}
          loading={busy}
          leftSection={<FolderSimplePlus size={ICON} weight="bold" aria-hidden="true" />}
        >
          Add project
        </Button>
      </div>
      <MoveDirectoryConfirm
        opened={asking !== null}
        path={asking?.folder.path ?? ''}
        projectLabel={asking?.label ?? ''}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking === null) return;
          const { folder: moved, projectId, label } = asking;
          setAsking(null);
          void guarded(() => moveInto(moved, projectId, label, true));
        }}
      />
    </form>
  );
}

function branchOf(declared: DeclaredDirectories): 'failed' | 'loading' | 'waiting' | 'fields' {
  if (declared.failed) return 'failed';
  if (!declared.settled) return 'loading';
  return declared.directories.length === 0 ? 'waiting' : 'fields';
}

export function SetupProjectForm(props: {
  readonly projects: ProjectsData;
  readonly machineNames: readonly string[];
  readonly declared: DeclaredDirectories;
  readonly target: string | null;
  readonly onTarget: (id: string) => void;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const branch = branchOf(props.declared);
  const before = useRef(branch);
  useEffect(() => {
    const was = before.current;
    before.current = branch;
    if (was === branch || branch === 'loading') return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    root.current?.querySelector<HTMLElement>(':is(input, select, button):not(:disabled)')?.focus();
  }, [branch]);
  return (
    <div ref={root}>
      <ProjectFormBody {...props} />
    </div>
  );
}
