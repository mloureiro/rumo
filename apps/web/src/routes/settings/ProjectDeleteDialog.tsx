import { Radio } from '@mantine/core';
import type { ProjectDeleteThen } from '@rumo/contract';
import { useState, type ReactNode } from 'react';

import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { Notice, failureSentence, useFailure, useSilentReason } from '../../components/index.js';
import { Trash } from '../../components/icons.js';
import type { ProjectEntry } from '../../projects/index.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { DialogTasks } from './DialogTasks.js';
import './project-delete.css';
import { useProjectUse } from './project-use.js';

export interface DeleteRequest {
  readonly project: ProjectEntry;
  readonly hasTasks: boolean;
}

const CHOICE = {
  root: 'rumo-delete-choice',
  label: 'rumo-delete-choice-label',
  inner: 'rumo-delete-choice-mark',
};

const runningSentence = (count: number): string =>
  count === 1 ? 'A task in this project is running' : `${count} tasks in this project are running`;

const capitalised = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

function RunningNotice(props: { readonly running: readonly BoardCard[] }): ReactNode {
  return (
    <Notice tone="danger">
      <div className="rumo-notice-title">{runningSentence(props.running.length)}</div>
      <DialogTasks tasks={props.running} linked />
    </Notice>
  );
}

function DeleteBody(props: {
  readonly request: DeleteRequest;
  readonly defaultLabel: string;
  readonly remove: (then: ProjectDeleteThen | undefined) => Promise<void>;
  readonly onClose: () => void;
}): ReactNode {
  const { project, hasTasks } = props.request;
  const [then, setThen] = useState<ProjectDeleteThen>('move-to-default');
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const use = useProjectUse(project.id);
  const silent = useSilentReason('Delete project');
  const refused = hasTasks && use.running.length > 0;
  const goes = use.severalEpics ? 'are' : 'is';
  const confirm = (): void => {
    setBusy(true);
    clear();
    void props
      .remove(hasTasks ? then : undefined)
      .then(props.onClose)
      .catch((error: unknown) => {
        report(failureSentence('The project could not be deleted.', error));
        setBusy(false);
      });
  };
  return (
    <ConfirmDialog
      opened
      title={`Delete ${project.label}?`}
      onClose={props.onClose}
      confirmLabel="Delete project"
      confirmIcon={<Trash size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      onConfirm={confirm}
      busy={busy}
      blocked={silent ?? (refused ? runningSentence(use.running.length) : null)}
      error={failure?.sentence}
      note={
        hasTasks ? (
          <>
            {use.counts === null ? null : <p className="rumo-delete-counts">{use.counts}</p>}
            <Radio.Group
              aria-label="What happens to them"
              value={then}
              onChange={(value) => setThen(value as ProjectDeleteThen)}
            >
              <div className="rumo-delete-choices">
                <Radio
                  classNames={CHOICE}
                  value="move-to-default"
                  label={`Move its tasks, schedules and directories to ${props.defaultLabel}`}
                />
                <Radio
                  classNames={CHOICE}
                  value="delete"
                  label="Delete its tasks, schedules and directories with the project"
                />
              </div>
            </Radio.Group>
            {use.epics === null ? null : (
              <p>
                {capitalised(use.epics)} {goes} deleted either way. Moved tasks stay without an
                epic.
              </p>
            )}
            {refused ? <RunningNotice running={use.running} /> : null}
          </>
        ) : use.epics === null ? undefined : (
          <p>
            {capitalised(use.epics)} {goes} deleted with it.
          </p>
        )
      }
    >
      {hasTasks
        ? `${project.label} still has tasks, schedules or directories. Choose what happens to them.`
        : `${project.label} has no tasks, schedules or directories. This cannot be undone.`}
    </ConfirmDialog>
  );
}

export function ProjectDeleteDialog(props: {
  readonly request: DeleteRequest | null;
  readonly defaultLabel: string;
  readonly remove: (then: ProjectDeleteThen | undefined) => Promise<void>;
  readonly onClose: () => void;
}): ReactNode {
  const { request, ...rest } = props;
  if (request === null) return null;
  return <DeleteBody key={request.project.id} request={request} {...rest} />;
}
