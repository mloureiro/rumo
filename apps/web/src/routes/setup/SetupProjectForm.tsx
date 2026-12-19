import { Button, NativeSelect, TextInput } from '@mantine/core';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { messageOf } from '../../auth/messages.js';
import { FolderSimplePlus } from '../../components/icons.js';
import { Notice, useFailure } from '../../components/index.js';
import type { PresentMachine } from '../../components/machines/index.js';
import { newProjectId, type ProjectsData } from '../../projects/index.js';
import type { ProjectRequest } from '../../projects/project-requests.js';
import {
  FOLDER_ERROR,
  FOLDER_HELP,
  FORM_ERRORS,
  isFullPath,
  optionLabel,
} from '../settings/AddDirectoryForm.js';
import { refusalSentence } from '../settings/ProjectDirectoriesSection.js';
import { useDirectoryRequests } from '../settings/project-detail-data.js';
import { WaitHint } from './SetupMachineStep.js';

const ICON = 'var(--rumo-icon-md)';

export function SetupProjectForm(props: {
  readonly projects: ProjectsData;
  readonly machines: readonly PresentMachine[];
  readonly target: string | null;
  readonly onTarget: (id: string) => void;
  readonly pending: ProjectRequest | null;
  readonly refused: ProjectRequest | null;
  readonly named: { readonly id: string; readonly name: string } | null;
}): ReactNode {
  const { projects, machines, target, pending, refused, named } = props;
  const requests = useDirectoryRequests();
  const [name, setName] = useState(refused === null ? '' : (named?.name ?? ''));
  const [path, setPath] = useState(refused?.path ?? '');
  const [picked, setPicked] = useState('');
  const { failure, report, clear } = useFailure();
  const error = failure?.sentence ?? null;
  const [busy, setBusy] = useState(false);
  const problemId = useId();

  const machine = machines.length === 1 ? (machines[0]?.machine.name ?? '') : picked;
  const trimmed = path.trim();
  const invalid = trimmed !== '' && !isFullPath(trimmed);
  const ready = name.trim() !== '' && machine !== '' && trimmed !== '' && !invalid && !busy;

  if (pending !== null) {
    return (
      <div className="rumo-setup-actions">
        <WaitHint>Waiting for {pending.machine} to add the folder…</WaitHint>
      </div>
    );
  }

  const submit = async (): Promise<void> => {
    setBusy(true);
    clear();
    try {
      let id = target ?? (refused === null ? null : (named?.id ?? null));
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
      if (refused !== null) await requests.dismiss(refused.id);
      const outcome = await requests.add({ machine, projectId: id, path: trimmed });
      if (outcome !== 'added') report(FORM_ERRORS[outcome]);
    } catch (cause) {
      report(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (ready) void submit();
  };

  return (
    <form onSubmit={onSubmit} aria-label="Add project">
      <p>A project is a folder the machine runs tasks in, usually a git repository.</p>
      <div className="rumo-setup-fields">
        <TextInput
          label="Project name"
          value={name}
          onChange={(event) => {
            setName(event.currentTarget.value);
            clear();
          }}
        />
        {machines.length > 1 ? (
          <NativeSelect
            label="Machine"
            value={machine}
            onChange={(event) => {
              setPicked(event.currentTarget.value);
              clear();
            }}
            data={[
              { value: '', label: 'Choose a machine' },
              ...machines.map((present) => ({
                value: present.machine.name,
                label: optionLabel(present),
              })),
            ]}
          />
        ) : null}
        <TextInput
          label="Folder"
          description={machine === '' ? FOLDER_HELP : `The full path on ${machine}.`}
          placeholder="/code/app"
          classNames={{ input: 'rumo-setup-path' }}
          value={path}
          error={invalid}
          aria-describedby={invalid ? problemId : undefined}
          onChange={(event) => {
            setPath(event.currentTarget.value);
            clear();
          }}
        />
        {invalid ? (
          <p id={problemId} className="rumo-settings-error">
            {FOLDER_ERROR}
          </p>
        ) : null}
      </div>
      {refused === null || error !== null ? null : (
        <Notice tone="danger">{refusalSentence(refused.machine, refused.reason)}</Notice>
      )}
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
    </form>
  );
}
