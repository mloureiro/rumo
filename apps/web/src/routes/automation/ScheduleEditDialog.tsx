import { PRIORITIES, type Priority } from '@rumo/contract';
import { Button, Group, Input, Modal, NativeSelect, Textarea, TextInput } from '@mantine/core';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { CalendarBlank, Check } from '../../components/icons.js';
import {
  FormFailure,
  PRIORITY_LABELS,
  SilentReason,
  failureSentence,
  useFailure,
  usePhone,
  useSilentReason,
} from '../../components/index.js';
import {
  placeBlock,
  RunsOn,
  useRunsOnData,
  type RunsOnValue,
} from '../../components/runs-on/index.js';
import { useDraft } from '../../drafts/index.js';
import { usePage } from '../../pages/index.js';
import { SCHEDULE_PROJECT_FEATURE } from '../../tasks/task-list.js';
import { IconPicker } from '../../new-task/IconPicker.js';
import { AutoDoneSwitch, Segments } from '../../new-task/index.js';
import { useProjects } from '../../projects/index.js';
import { effortOptions, isEffort, modelOptions } from '../task/details-model.js';
import {
  formOf,
  placeOf,
  problemsOf,
  repeatText,
  UNIT_MS,
  type EndKind,
  type FormProblems,
  type IntervalUnit,
  type ScheduleEdit,
  type ScheduleForm,
  type ScheduleView,
} from './schedule-model.js';
import { ProjectName } from './ScheduleParts.js';

const DIALOG = { content: 'rumo-auto-dialog', title: 'rumo-auto-dialog-title' };
const SHEET = {
  ...DIALOG,
  content: 'rumo-auto-dialog rumo-sheet',
  body: 'rumo-sheet-body',
};
const UNREADABLE_HINT = 'The schedule may have been saved: close this and check its row.';

const MOVES = 'A task that already started stays in its project.';

const PRIORITY_SEGMENTS = PRIORITIES.map((priority) => ({
  value: priority,
  label: PRIORITY_LABELS[priority],
  icon: null,
}));

const END_SEGMENTS: readonly { value: EndKind; label: string; icon: null }[] = [
  { value: 'never', label: 'Never', icon: null },
  { value: 'runs', label: 'After … runs', icon: null },
  { value: 'on', label: 'On …', icon: null },
];

function EditForm(props: {
  readonly view: ScheduleView;
  readonly listed: readonly ScheduleView[];
  readonly onClose: () => void;
  readonly onSave: (view: ScheduleView, edit: ScheduleEdit) => Promise<unknown>;
}): ReactNode {
  const { view, listed, onClose, onSave } = props;
  const { wire } = view;
  const page = usePage();
  const phone = usePhone();
  const projects = useProjects()?.projects ?? [];
  const [projectId, setProjectId] = useState(wire.projectId);
  const project = projects.find((entry) => entry.id === projectId);
  const movable =
    page?.features.includes(SCHEDULE_PROJECT_FEATURE) === true &&
    projects.some((entry) => entry.id === wire.projectId);
  const [place, setPlace] = useState<RunsOnValue>(placeOf(wire));
  const prompt = view.prompt ?? '';
  const [titleDraft, setTitleDraft] = useDraft(`schedule:${wire.id}:title`, view.title);
  const [promptDraft, setPromptDraft] = useDraft(`schedule:${wire.id}:prompt`, prompt);
  const [title, setTitle] = useState(titleDraft === '' ? view.title : titleDraft);
  const [text, setText] = useState(promptDraft === '' ? prompt : promptDraft);
  const [priority, setPriority] = useState<Priority>(wire.priority);
  const [autoDone, setAutoDone] = useState(wire.autoDone);
  const [icon, setIcon] = useState<string | undefined>(undefined);
  const [model, setModel] = useState(wire.model ?? '');
  const [effort, setEffort] = useState<string>(wire.effort ?? '');
  const [form, setForm] = useState<ScheduleForm>(() => formOf(wire));
  const [problems, setProblems] = useState<FormProblems>({});
  const { failure, report, clear } = useFailure();
  const [titleError, setTitleError] = useState<string | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const runsOn = useRunsOnData(projectId);
  const blocked = placeBlock(runsOn, place) !== null;
  const silent = useSilentReason('Save schedule');
  const silentId = useId();

  const changeTitle = (next: string): void => {
    setTitle(next);
    setTitleError(null);
    setTitleDraft(next === view.title ? '' : next);
  };
  const changePrompt = (next: string): void => {
    setText(next);
    setPromptError(null);
    setPromptDraft(next === prompt ? '' : next);
  };

  const changeProject = (next: string): void => {
    setProjectId(next);
    setPlace(next === wire.projectId ? placeOf(wire) : null);
  };

  const changeForm = (change: Partial<ScheduleForm>): void => {
    setForm((current) => ({ ...current, ...change }));
    setProblems({});
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (silent !== null) return;
    clear();
    const missingTitle = title.trim() === '';
    const missingPrompt = text.trim() === '';
    setTitleError(missingTitle ? 'Give the schedule a title.' : null);
    setPromptError(missingPrompt ? 'Write the prompt.' : null);
    const found = problemsOf(wire, form);
    setProblems(found);
    if (missingTitle || missingPrompt || Object.keys(found).length > 0) return;
    setBusy(true);
    onSave(view, {
      title: title.trim(),
      icon: icon === '' ? null : icon,
      prompt: text,
      priority,
      model: model === '' ? null : model,
      effort: isEffort(effort) ? effort : null,
      autoDone,
      projectId,
      place,
      form,
    })
      .then(() => {
        setTitleDraft('');
        setPromptDraft('');
        onClose();
      })
      .catch((cause: unknown) =>
        report(
          failureSentence('The schedule could not be saved.', cause, {
            unreadable: UNREADABLE_HINT,
          }),
        ),
      )
      .finally(() => setBusy(false));
  };

  return (
    <form onSubmit={submit} className={phone ? 'rumo-sheet-form' : undefined}>
      <div className="rumo-auto-form">
        <div className="rumo-auto-form-title rumo-auto-form-wide">
          <IconPicker value={icon ?? view.icon ?? ''} onChange={setIcon} label="Schedule icon" />
          <TextInput
            label="Title"
            value={title}
            error={titleError}
            onChange={(event) => changeTitle(event.currentTarget.value)}
            data-autofocus
          />
        </div>
        <Textarea
          className="rumo-auto-form-wide"
          label="Prompt"
          autosize
          minRows={3}
          value={text}
          error={promptError}
          onChange={(event) => changePrompt(event.currentTarget.value)}
        />
        {movable ? (
          <NativeSelect
            className="rumo-auto-choice"
            label="Project"
            inputWrapperOrder={['label', 'input', 'description']}
            {...(projectId === wire.projectId ? {} : { description: MOVES })}
            value={projectId}
            data={projects
              .filter((entry) => !entry.archived || entry.id === wire.projectId)
              .map((entry) => ({ value: entry.id, label: entry.label }))}
            onChange={(event) => changeProject(event.currentTarget.value)}
          />
        ) : (
          <div className="rumo-auto-field">
            <span className="rumo-auto-field-name">Project</span>
            <span className="rumo-auto-fixed">
              {project === undefined ? 'This project' : <ProjectName project={project} />}
            </span>
          </div>
        )}
        {wire.everyMs === null ? (
          <div className="rumo-auto-field">
            <span className="rumo-auto-field-name">Repeat</span>
            <span className="rumo-auto-fixed">{repeatText(wire, listed)}</span>
          </div>
        ) : (
          <Input.Wrapper label="Repeat" labelElement="div" error={problems.every}>
            <div className="rumo-auto-form-line">
              <span>Every</span>
              <TextInput
                className="rumo-auto-number"
                aria-label="Every"
                inputMode="numeric"
                value={form.every}
                error={problems.every !== undefined}
                onChange={(event) => changeForm({ every: event.currentTarget.value })}
              />
              <NativeSelect
                className="rumo-auto-unit"
                aria-label="Unit"
                value={form.unit}
                data={Object.keys(UNIT_MS)}
                onChange={(event) =>
                  changeForm({ unit: event.currentTarget.value as IntervalUnit })
                }
              />
            </div>
          </Input.Wrapper>
        )}
        {wire.after === null ? (
          <TextInput
            className="rumo-auto-date"
            label="Starts"
            type="datetime-local"
            leftSection={<CalendarBlank size="var(--rumo-icon-sm)" weight="bold" aria-hidden />}
            value={form.start}
            error={problems.start}
            onChange={(event) => changeForm({ start: event.currentTarget.value })}
          />
        ) : null}
        <div className="rumo-auto-field">
          <span className="rumo-auto-field-name">Ends</span>
          <Segments
            label="Ends"
            value={form.end}
            options={END_SEGMENTS}
            onChange={(end) => changeForm({ end })}
          />
          {form.end === 'runs' ? (
            <TextInput
              className="rumo-auto-number"
              label="Runs left"
              {...(wire.occurrenceTaskId === null
                ? {}
                : { description: 'Counts the run that is already a task' })}
              inputMode="numeric"
              value={form.runs}
              error={problems.runs}
              onChange={(event) => changeForm({ runs: event.currentTarget.value })}
            />
          ) : null}
          {form.end === 'on' ? (
            <TextInput
              className="rumo-auto-date"
              label="Last day"
              type="date"
              value={form.on}
              error={problems.on}
              onChange={(event) => changeForm({ on: event.currentTarget.value })}
            />
          ) : null}
        </div>
        <TextInput
          className="rumo-auto-number"
          label="Max at once"
          inputMode="numeric"
          placeholder="No limit"
          value={form.most}
          error={problems.most}
          onChange={(event) => changeForm({ most: event.currentTarget.value })}
        />
        <div className="rumo-auto-field">
          <span className="rumo-auto-field-name">Priority</span>
          <Segments
            label="Priority"
            value={priority}
            options={PRIORITY_SEGMENTS}
            onChange={setPriority}
          />
        </div>
        {page?.features.includes('directories') === true ? (
          <Input.Wrapper className="rumo-auto-form-wide" label="Runs on" labelElement="div">
            <RunsOn
              value={place}
              key={projectId}
              projectId={projectId}
              projectLabel={project?.label ?? 'This project'}
              onChange={setPlace}
              onLeave={onClose}
              keepUnlisted={{ path: null }}
            />
          </Input.Wrapper>
        ) : null}
        <NativeSelect
          className="rumo-auto-choice"
          label="Model"
          value={model}
          data={[...modelOptions(wire.model)]}
          onChange={(event) => setModel(event.currentTarget.value)}
        />
        <NativeSelect
          className="rumo-auto-choice"
          label="Effort"
          value={effort}
          data={effortOptions().map((option) =>
            option.value === '' ? { ...option, label: 'Default' } : { ...option },
          )}
          onChange={(event) => setEffort(event.currentTarget.value)}
        />
        <AutoDoneSwitch checked={autoDone} onChange={setAutoDone} />
        <div className="rumo-auto-form-wide">
          <FormFailure reason={failure?.sentence ?? null} />
        </div>
      </div>
      <Group gap="xs" justify={phone ? 'flex-start' : 'flex-end'} className="rumo-form-footer">
        <SilentReason id={silentId} reason={silent} />
        <Button variant="subtle" color="var(--rumo-text)" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="default"
          className="rumo-auto-accent"
          loading={busy}
          disabled={blocked || silent !== null}
          aria-describedby={silent === null ? undefined : silentId}
          leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        >
          Save schedule
        </Button>
      </Group>
    </form>
  );
}

export function ScheduleEditDialog(props: {
  readonly view: ScheduleView | null;
  readonly listed?: readonly ScheduleView[];
  readonly onClose: () => void;
  readonly onSave: (view: ScheduleView, edit: ScheduleEdit) => Promise<unknown>;
}): ReactNode {
  const { view, listed = [], onClose, onSave } = props;
  const phone = usePhone();
  return (
    <Modal
      opened={view !== null}
      onClose={onClose}
      title="Edit schedule"
      {...(phone ? { fullScreen: true } : { centered: true })}
      size={760}
      classNames={phone ? SHEET : DIALOG}
    >
      {view === null ? null : (
        <EditForm
          key={view.wire.id}
          view={view}
          listed={listed}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}
