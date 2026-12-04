import { PRIORITIES } from '@rumo/contract';
import { Button, Modal, Textarea, TextInput } from '@mantine/core';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { ArrowDown, ArrowUp, Equals, Flame, Plus } from '../components/icons.js';
import { usePhone } from '../components/layout-tier.js';
import { dialogPortal } from '../components/PageStart.js';
import { isApplePlatform } from '../components/platform.js';
import { RunsOn, type RunsOnValue } from '../components/runs-on/index.js';
import { useRunsOnData } from '../components/runs-on/runs-on-data.js';
import { directoryOf } from '../components/runs-on/runs-on-model.js';
import { useDraft, useLastDirectoryStore } from '../drafts/index.js';
import { useRecentIcons } from '../pages/index.js';
import { useProjectFilter } from '../projects/project-filter.js';
import { newTaskId } from '../routes/task/compose.js';
import { IconPicker } from './IconPicker.js';
import { MoreOptions } from './MoreOptions.js';
import { useNewTaskOptions, type NewTaskOptions, type ProjectOption } from './new-task-data.js';
import {
  buildCreate,
  formProblems,
  isBlankForm,
  restoreForm,
  type NewTaskForm,
  type NewTaskPreset,
} from './new-task-model.js';
import './new-task.css';
import { ProjectPill } from './ProjectPill.js';
import { Segments, type Segment } from './Segments.js';
import { WhenFields } from './WhenFields.js';

const DRAFT_NAME = 'new';

const ICON = 'var(--rumo-icon-sm)';

const PRIORITY_OPTIONS: Record<NewTaskForm['priority'], Segment<NewTaskForm['priority']>> = {
  urgent: {
    value: 'urgent',
    label: 'Urgent',
    tone: 'urgent',
    icon: <Flame size={ICON} weight="fill" aria-hidden="true" />,
  },
  high: {
    value: 'high',
    label: 'High',
    tone: 'high',
    icon: <ArrowUp size={ICON} weight="bold" aria-hidden="true" />,
  },
  normal: {
    value: 'normal',
    label: 'Normal',
    icon: <Equals size={ICON} weight="bold" aria-hidden="true" />,
  },
  low: {
    value: 'low',
    label: 'Low',
    icon: <ArrowDown size={ICON} weight="bold" aria-hidden="true" />,
  },
};

const PRIORITY_SEGMENTS = PRIORITIES.map((priority) => PRIORITY_OPTIONS[priority]);

const DRAFT_NOTE = 'Unsent text is kept as a draft on this device.';

function chosenProject(
  projects: readonly ProjectOption[],
  picked: string,
  filtered: string | null,
): string {
  const known = (id: string | null): id is string =>
    id !== null && id !== '' && projects.some((project) => project.id === id);
  if (known(picked)) return picked;
  if (known(filtered)) return filtered;
  return projects.find((project) => project.isDefault)?.id ?? '';
}

const sentProject = (projects: readonly ProjectOption[], projectId: string): string =>
  projects.find((project) => project.isDefault)?.id === projectId ? '' : projectId;

function CreateHint(): ReactNode {
  const apple = isApplePlatform();
  return (
    <span className="rumo-new-task-hint">
      <kbd>{apple ? '⌘' : 'Ctrl'}</kbd>
      <kbd>{apple ? '⏎' : 'Enter'}</kbd>
      creates. {DRAFT_NOTE}
    </span>
  );
}

function Fields(props: {
  readonly options: NewTaskOptions;
  readonly preset: NewTaskPreset | null;
  readonly onCreated: () => void;
}): ReactNode {
  const { options, preset, onCreated } = props;
  const phone = usePhone();
  const [raw, setRaw] = useDraft(DRAFT_NAME);
  const lastDirectory = useLastDirectoryStore();
  const recentIcons = useRecentIcons();
  const [submitting, setSubmitting] = useState(false);
  const [pending, setPending] = useState<NewTaskPreset | null>(preset);
  const form = useMemo(() => ({ ...restoreForm(raw), ...pending }), [raw, pending]);
  const remembered = useMemo(() => lastDirectory?.read() ?? null, [lastDirectory]);
  const { projectId: filtered } = useProjectFilter();
  const projectId = chosenProject(options.projects, form.projectId, filtered);
  const projectLabel =
    options.projects.find((project) => project.id === projectId)?.label ?? 'This project';
  const runsOn = useRunsOnData(projectId);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    promptRef.current?.focus({ preventScroll: true });
  }, []);

  const candidate: RunsOnValue =
    form.directoryId === null
      ? remembered
      : form.directoryId !== '' && form.machine !== ''
        ? { machine: form.machine, directoryId: form.directoryId }
        : null;
  const place = directoryOf(runsOn.groups, candidate) === null ? null : candidate;
  const problems = formProblems(form);
  const canCreate = form.prompt.trim() !== '' && Object.keys(problems).length === 0 && !submitting;

  useEffect(() => {
    setPending(preset);
  }, [preset]);

  const change = (next: Partial<NewTaskForm>): void => {
    const merged = { ...form, ...next };
    setPending(null);
    setRaw(isBlankForm(merged) ? '' : JSON.stringify(merged));
  };

  const choosePlace = (value: RunsOnValue): void => {
    if (value === null && form.directoryId === null && place === null) return;
    change({ directoryId: value?.directoryId ?? '', machine: value?.machine ?? '' });
  };

  const submit = async (): Promise<void> => {
    if (!canCreate) return;
    setSubmitting(true);
    try {
      const request = await buildCreate(
        options.keys,
        {
          ...form,
          projectId: sentProject(options.projects, projectId),
          directoryId: place?.directoryId ?? '',
          machine: place?.machine ?? '',
        },
        newTaskId(),
      );
      await options.create(request);
      if (place !== null) lastDirectory?.write(place);
      setRaw('');
      onCreated();
    } catch {
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
  };

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    void submit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    const modified = isApplePlatform() ? event.metaKey : event.ctrlKey;
    if (event.key !== 'Enter' || !modified || event.defaultPrevented) return;
    event.preventDefault();
    void submit();
  };

  const create = (
    <Button
      type="submit"
      disabled={!canCreate}
      loading={submitting}
      fullWidth={phone}
      leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
    >
      Create task
    </Button>
  );

  return (
    <form
      className="rumo-new-task"
      data-phone={phone ? '' : undefined}
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
    >
      <div className="rumo-new-task-fields">
        <Textarea
          ref={promptRef}
          label="Prompt"
          autosize
          minRows={phone ? 3 : 4}
          maxRows={14}
          value={form.prompt}
          onChange={(event) => change({ prompt: event.currentTarget.value })}
          data-autofocus
        />
        <div className="rumo-new-task-title">
          <IconPicker
            value={form.icon}
            recent={recentIcons.icons}
            onChange={(icon) => {
              change({ icon });
              recentIcons.record(icon);
            }}
          />
          <TextInput
            label={
              <>
                Title <span className="rumo-new-task-optional">(optional)</span>
              </>
            }
            placeholder="First line of the prompt"
            value={form.title}
            onChange={(event) => change({ title: event.currentTarget.value })}
          />
        </div>
        <div className="rumo-quick">
          <span className="rumo-quick-label">When</span>
          <WhenFields
            form={form}
            problems={problems}
            schedules={options.schedules}
            onChange={change}
          />
          <span className="rumo-quick-label">Priority</span>
          <Segments
            label="Priority"
            value={form.priority}
            options={PRIORITY_SEGMENTS}
            onChange={(priority) => change({ priority })}
          />
          {options.projects.length > 0 ? (
            <>
              <span className="rumo-quick-label">Project</span>
              <div>
                <ProjectPill
                  projects={options.projects}
                  value={projectId}
                  onChange={(next) => change({ projectId: next, directoryId: null, machine: '' })}
                />
              </div>
            </>
          ) : null}
          {options.directoriesEnabled ? (
            <>
              <span className="rumo-quick-label" data-top="">
                Runs on
              </span>
              <RunsOn
                value={candidate}
                projectId={projectId}
                projectLabel={projectLabel}
                onChange={choosePlace}
              />
            </>
          ) : null}
        </div>
        <MoreOptions
          form={form}
          problems={problems}
          options={options}
          pinnedMachine={place?.machine ?? null}
          onChange={change}
        />
      </div>
      <div className="rumo-new-task-foot">
        {phone ? (
          <>
            {create}
            <span className="rumo-new-task-note">{DRAFT_NOTE}</span>
          </>
        ) : (
          <>
            <CreateHint />
            {create}
          </>
        )}
      </div>
    </form>
  );
}

function Body(props: {
  readonly preset: NewTaskPreset | null;
  readonly onClose: () => void;
}): ReactNode {
  const options = useNewTaskOptions();
  return options === null ? null : (
    <Fields options={options} preset={props.preset} onCreated={props.onClose} />
  );
}

export function NewTaskDialog(props: {
  readonly opened: boolean;
  readonly preset: NewTaskPreset | null;
  readonly onClose: () => void;
}): ReactNode {
  const phone = usePhone();
  return (
    <Modal
      opened={props.opened}
      onClose={props.onClose}
      title="New task"
      centered={!phone}
      fullScreen={phone}
      {...(phone ? {} : { size: 600, yOffset: 'calc(var(--rumo-header-h) + var(--rumo-space-4))' })}
      classNames={{
        content: 'rumo-new-task-modal',
        header: 'rumo-new-task-header',
        title: 'rumo-new-task-heading',
        body: 'rumo-new-task-modal-body',
      }}
      {...(phone
        ? {
            closeButtonProps: {
              'aria-label': 'Cancel',
              icon: 'Cancel',
              className: 'rumo-new-task-cancel',
            },
          }
        : {})}
      portalProps={dialogPortal()}
      withOverlay={false}
      trapFocus={false}
      lockScroll={false}
      closeOnClickOutside={false}
      styles={{ inner: { pointerEvents: 'none' }, content: { pointerEvents: 'auto' } }}
    >
      <Body preset={props.preset} onClose={props.onClose} />
    </Modal>
  );
}
