import { Button, Textarea } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';

import { GateActions } from '../../components/gate-parts.js';
import { ArrowSquareOut, Plus } from '../../components/icons.js';
import {
  Notice,
  SilentReason,
  failureSentence,
  useFailure,
  useSilentReason,
} from '../../components/index.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { buildCreate, emptyForm } from '../../new-task/new-task-model.js';
import { useNewTaskOptions } from '../../new-task/new-task-data.js';
import { SAY_HI_PROMPT, SAY_HI_TITLE, type StepState } from '../../setup/index.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { newTaskId } from '../../tasks/new-task-id.js';

const ICON = 'var(--rumo-icon-md)';

export const taskHref = (id: string): string => `/tasks/${id}`;

export function SetupTaskPreview(): ReactNode {
  return (
    <>
      <div className="rumo-setup-example">
        <strong>{SAY_HI_TITLE}</strong>
        {SAY_HI_PROMPT}
      </div>
      <GateActions reason="Add a project with a folder first." reasonId="first-task-reason">
        <Button
          variant="default"
          disabled
          aria-describedby="first-task-reason"
          leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
        >
          Create task
        </Button>
      </GateActions>
    </>
  );
}

export function SetupFirstTask(props: {
  readonly step: StepState;
  readonly projectLabel: string;
  readonly sentProjectId: string;
  readonly cards: readonly BoardCard[];
  readonly onCreated?: (id: string) => void;
}): ReactNode {
  const { step, cards } = props;
  const options = useNewTaskOptions();
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState(SAY_HI_PROMPT);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const error = failure?.sentence ?? null;
  const focusWhenShown = useRef(false);
  const silent = useSilentReason('Create task');
  const silentId = useId();

  const taskId = createdId ?? (step.kind === 'running' ? step.taskId : null);
  const card =
    taskId === null ? undefined : cards.find((candidate) => candidate.task.id === taskId);

  if (taskId !== null) {
    const status: TaskStatus =
      card?.task.status ?? (step.kind === 'running' ? step.status : 'todo');
    return (
      <>
        <div className="rumo-setup-task">
          <StatusBadge status={status} />
          <Link to={taskHref(taskId)}>{card?.title ?? SAY_HI_TITLE}</Link>
        </div>
        <div className="rumo-setup-actions">
          <span className="rumo-setup-hint">
            The step finishes when the task reaches Needs me or Done.
          </span>
          <Button
            ref={(node) => {
              if (node !== null && focusWhenShown.current) {
                focusWhenShown.current = false;
                node.focus();
              }
            }}
            variant="default"
            leftSection={<ArrowSquareOut size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => void navigate(taskHref(taskId))}
          >
            Open task
          </Button>
        </div>
      </>
    );
  }

  const ready = options !== null && prompt.trim() !== '' && !busy && silent === null;

  const submit = async (): Promise<void> => {
    if (options === null) return;
    setBusy(true);
    clear();
    focusWhenShown.current = true;
    try {
      const id = newTaskId();
      props.onCreated?.(id);
      const request = await buildCreate(
        options.keys,
        { ...emptyForm(), prompt, title: SAY_HI_TITLE, projectId: props.sentProjectId },
        id,
      );
      await options.create(request);
      setCreatedId(id);
    } catch (cause) {
      focusWhenShown.current = false;
      report(failureSentence('The task could not be created.', cause));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (ready) void submit();
  };

  return (
    <form onSubmit={onSubmit} aria-label="First task">
      <p>Send a first task to check that everything works. It changes no file.</p>
      <Textarea
        label="Prompt"
        autosize
        minRows={3}
        maxRows={8}
        value={prompt}
        onChange={(event) => {
          setPrompt(event.currentTarget.value);
          clear();
        }}
      />
      {error === null ? null : <Notice tone="danger">{error}</Notice>}
      <SilentReason id={silentId} reason={silent} />
      <div className="rumo-setup-actions">
        <span className="rumo-setup-hint">Runs in {props.projectLabel} on any machine</span>
        <Button
          type="submit"
          disabled={!ready}
          aria-describedby={silent === null ? undefined : silentId}
          loading={busy}
          leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
        >
          Create task
        </Button>
      </div>
    </form>
  );
}
