import { Button, Title, VisuallyHidden } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router';

import { ArrowSquareOut, Kanban } from '../../components/icons.js';
import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { usePhone } from '../../components/index.js';
import { machinePresenceKey, useMachinePresence } from '../../components/machines/index.js';
import { usePage } from '../../pages/index.js';
import { useProjects } from '../../projects/index.js';
import { PROJECT_DIRECTORIES, useProjectRequests } from '../../projects/project-requests.js';
import { STEP_ORDER, type SetupState, type StepKey } from '../../setup/index.js';
import { boardKey, useTaskList } from '../../tasks/task-list.js';
import { useProjectDirectories } from '../settings/project-detail-data.js';
import { SetupFirstTask, taskHref } from './SetupFirstTask.js';
import { SetupMachineStep } from './SetupMachineStep.js';
import { SetupProjectForm } from './SetupProjectForm.js';
import { SetupStep, type StepMark } from './SetupStep.js';
import './setup.css';

export const SETUP_POLL_MS = 5_000;

const NAMES: Readonly<Record<StepKey, string>> = {
  account: 'Account',
  machine: 'Machine',
  project: 'Project',
  'first-task': 'First task',
};

const ICON = 'var(--rumo-icon-md)';
const LEAD =
  'Four steps and Rumo runs its first task. You can leave and come back: the guide picks up where you stopped.';

function useRefreshWhile(waiting: boolean): void {
  const queryClient = useQueryClient();
  const page = usePage();
  const serverId = page?.serverId ?? null;
  const keyId = page?.keys.keyId ?? null;
  useEffect(() => {
    if (!waiting || serverId === null || keyId === null) return undefined;
    const base = [...boardKey(serverId, keyId), 'page'];
    const timer = setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: machinePresenceKey(serverId, keyId) });
      void queryClient.invalidateQueries({ queryKey: [...base, 'project-directory-counts'] });
      void queryClient.invalidateQueries({ queryKey: [...base, 'directory-requests'] });
      void queryClient.invalidateQueries({ queryKey: [...base, PROJECT_DIRECTORIES] });
    }, SETUP_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, serverId, keyId, queryClient]);
}

function useStepAnnouncer(state: SetupState, root: RefObject<HTMLElement | null>): string {
  const [message, setMessage] = useState('');
  const doneNow = STEP_ORDER.map((key) => state.steps[key].kind === 'done').join();
  const before = useRef(doneNow);
  const next = state.next;
  useEffect(() => {
    const was = before.current.split(',');
    before.current = doneNow;
    const turned = STEP_ORDER.filter(
      (key, index) => doneNow.split(',')[index] === 'true' && was[index] !== 'true',
    ).at(-1);
    if (turned === undefined) return;
    setMessage(
      next === null
        ? `${NAMES[turned]} is done.`
        : `${NAMES[turned]} is done. Next: ${NAMES[next]}.`,
    );
    if (next === null) return;
    root.current
      ?.querySelector<HTMLElement>(
        `[data-step="${next}"] :is(input, textarea, select, button):not(:disabled)`,
      )
      ?.focus();
  }, [doneNow, next, root]);
  return message;
}

export function SetupGuide(props: {
  readonly state: SetupState;
  readonly titleOrder: 1 | 2;
  readonly onSkip: () => void;
  readonly onLeave: () => void;
  readonly onTaskCreated?: (id: string) => void;
}): ReactNode {
  const { state } = props;
  const root = useRef<HTMLElement>(null);
  const titleId = useId();
  const navigate = useNavigate();
  const phone = usePhone();
  const presence = useMachinePresence();
  const projectsData = useProjects();
  const cards = useTaskList().tasks.data ?? [];
  const [target, setTarget] = useState<string | null>(null);

  const seen = useMemo(
    () => (presence.machines ?? []).filter((present) => present.lastSeenAt !== null),
    [presence.machines],
  );
  const requests = useProjectRequests(target ?? state.projectId).data ?? [];
  const pending = requests.find((request) => request.state === 'pending') ?? null;
  const refused = pending === null ? (requests.find((r) => r.state === 'refused') ?? null) : null;
  const directories = useProjectDirectories(
    state.projectId ?? '',
    state.projectId === null ? undefined : seen.map((present) => present.machine.name),
  ).directories;

  const machineStep = state.steps.machine;
  useRefreshWhile(machineStep.kind === 'waiting' || pending !== null);
  const announcement = useStepAnnouncer(state, root);

  const projectLabel =
    projectsData?.projects?.find((project) => project.id === state.projectId)?.label ?? 'Default';
  const projectEntry = projectsData?.projects?.find((project) => project.id === state.projectId);
  const machineName = seen[0]?.machine.name ?? null;
  const firstTask = cards.find(
    (card) =>
      card.task.projectId === state.projectId &&
      (card.task.status === 'needs-me' || card.task.status === 'done'),
  );
  const finished = state.next === null;

  const markOf = (key: StepKey): StepMark =>
    state.steps[key].kind === 'done' ? 'done' : state.next === key ? 'next' : 'later';

  const wordOf = (key: StepKey): string | null => {
    const mark = markOf(key);
    if (mark === 'done') return 'Done';
    if (mark === 'later') return null;
    const step = state.steps[key];
    if (key === 'machine' && step.kind === 'waiting') return `Waiting for ${step.machine}`;
    if (key === 'project' && pending !== null) return 'Waiting for the folder';
    if (key === 'project' && refused !== null) return 'Refused';
    if (key === 'first-task' && step.kind === 'running') return 'Running';
    return 'Next';
  };

  const directory = directories?.[0];
  const taskDone = state.steps['first-task'].kind === 'done';
  const summaryTexts: Readonly<Record<StepKey, string>> = {
    account: 'Encryption is set up and unlocked.',
    machine:
      state.steps.machine.kind === 'done'
        ? `${machineName ?? 'A machine'} is ${seen[0]?.online === false ? 'offline' : 'online'}.`
        : 'Add the computer that runs the tasks.',
    project:
      state.steps.project.kind === 'done'
        ? directory === undefined
          ? `${projectLabel} has a folder.`
          : `${projectLabel} · ${directory.path} on ${directory.machine}`
        : 'Name a project and add its folder.',
    'first-task': !taskDone
      ? 'Run "Say hi" to check it all works.'
      : firstTask === undefined
        ? 'The first task has run.'
        : `${firstTask.title} is in ${STATUS_LOOKS[firstTask.task.status].label}.`,
  };
  const summaries: Readonly<Record<StepKey, ReactNode>> = {
    ...summaryTexts,
    'first-task':
      taskDone && firstTask !== undefined ? (
        <>
          <Link to={taskHref(firstTask.task.id)}>{firstTask.title}</Link> is in{' '}
          {STATUS_LOOKS[firstTask.task.status].label}.
        </>
      ) : (
        summaryTexts['first-task']
      ),
  };

  const bodyOf = (key: StepKey): ReactNode => {
    if (markOf(key) !== 'next') return undefined;
    const step = state.steps[key];
    switch (key) {
      case 'machine':
        return <SetupMachineStep waitingFor={step.kind === 'waiting' ? step.machine : null} />;
      case 'project':
        return projectsData === null ? undefined : (
          <SetupProjectForm
            projects={projectsData}
            machines={seen}
            target={target}
            onTarget={setTarget}
            pending={pending}
            refused={refused}
            named={
              projectEntry?.name == null ? null : { id: projectEntry.id, name: projectEntry.name }
            }
          />
        );
      case 'first-task':
        return (
          <SetupFirstTask
            step={step}
            projectLabel={projectLabel}
            sentProjectId={projectEntry?.isDefault === true ? '' : (state.projectId ?? '')}
            cards={cards}
            {...(props.onTaskCreated === undefined ? {} : { onCreated: props.onTaskCreated })}
          />
        );
      default:
        return undefined;
    }
  };

  const steps = STEP_ORDER.map((key) => (
    <SetupStep
      key={key}
      stepKey={key}
      name={NAMES[key]}
      mark={markOf(key)}
      word={wordOf(key)}
      summary={summaries[key]}
      summaryTitle={summaryTexts[key]}
    >
      {bodyOf(key)}
    </SetupStep>
  ));

  return (
    <section ref={root} className="rumo-setup" aria-labelledby={titleId}>
      <Title order={props.titleOrder} id={titleId} className="rumo-setup-title">
        {finished ? 'Rumo is ready' : 'Set up Rumo'}
      </Title>
      <p className="rumo-setup-lead">
        {finished
          ? `The first task ran${machineName === null ? '' : ` on ${machineName}`} in ${projectLabel}. New tasks go through New task${phone ? '' : ', or press C'}.`
          : LEAD}
      </p>
      <ol className="rumo-setup-steps">{steps}</ol>
      <VisuallyHidden>
        <div role="status" aria-live="polite">
          {announcement}
        </div>
      </VisuallyHidden>
      {finished ? (
        <div className="rumo-setup-actions rumo-setup-finish">
          {firstTask === undefined ? null : (
            <Button
              variant="default"
              leftSection={<ArrowSquareOut size={ICON} weight="bold" aria-hidden="true" />}
              onClick={() => void navigate(taskHref(firstTask.task.id))}
            >
              Open the task
            </Button>
          )}
          <Button
            variant="default"
            leftSection={<Kanban size={ICON} weight="bold" aria-hidden="true" />}
            onClick={props.onLeave}
          >
            Go to board
          </Button>
        </div>
      ) : (
        <div className="rumo-setup-skip">
          <Button variant="subtle" color="var(--rumo-text-muted)" onClick={props.onSkip}>
            Skip set-up
          </Button>
        </div>
      )}
    </section>
  );
}
