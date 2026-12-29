import { Radio, Stack } from '@mantine/core';
import type { ProjectDeleteThen } from '@rumo/contract';
import { useState, type ReactNode } from 'react';

import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { failureSentence, useFailure, useSilentReason } from '../../components/index.js';
import { Trash } from '../../components/icons.js';
import type { ProjectEntry } from '../../projects/index.js';

export interface DeleteRequest {
  readonly project: ProjectEntry;
  readonly hasTasks: boolean;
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
  const silent = useSilentReason('Delete project');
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
      blocked={silent}
      error={failure?.sentence}
      note={
        hasTasks ? (
          <Radio.Group
            aria-label="What happens to them"
            value={then}
            onChange={(value) => setThen(value as ProjectDeleteThen)}
          >
            <Stack gap="xs">
              <Radio
                value="move-to-default"
                label={`Move its tasks, schedules and directories to ${props.defaultLabel}`}
              />
              <Radio
                value="delete"
                label="Delete its tasks, schedules and directories with the project"
              />
            </Stack>
          </Radio.Group>
        ) : undefined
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
