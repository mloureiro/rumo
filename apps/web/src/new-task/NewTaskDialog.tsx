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

import { FormFailure } from '../components/FormFailure.js';
import { Plus } from '../components/icons.js';
import { usePhone } from '../components/layout-tier.js';
import { dialogPortal } from '../components/PageStart.js';
import { isSubmitKey, submitKeys } from '../components/platform.js';
import { useFailure } from '../components/use-failure.js';
import {
  directoryOf,
  placeBlock,
  RunsOn,
  useRunsOnData,
  type RunsOnValue,
} from '../components/runs-on/index.js';
import { useDraft, useLastDirectoryStore } from '../drafts/index.js';
import {
  epicOptions,
  NewEpicDialog,
  newEpicAction,
  useEpicFilter,
  useEpics,
} from '../epics/index.js';
import { useRecentIcons } from '../pages/index.js';
import { useProjectFilter } from '../projects/project-filter.js';
import { newTaskId } from '../tasks/new-task-id.js';
import { ServerUnavailable } from '../transport/client.js';
import { IconPicker } from './IconPicker.js';
import { failureSentence, type WaitsChip } from '../components/index.js';
import { MoreOptions, type EpicChoice, type WaitsChoice } from './MoreOptions.js';
import { useNewTaskOptions, type NewTaskOptions, type ProjectOption } from './new-task-data.js';
import {
  buildCreate,
  chosenEpic,
  formProblems,
  isBlankForm,
  restoreForm,
  type NewTaskForm,
  type NewTaskPreset,
} from './new-task-model.js';
import './new-task.css';
import { PrioritySegments } from './PrioritySegments.js';
import { ProjectPill } from './ProjectPill.js';
import { WhenFields } from './WhenFields.js';

const DRAFT_NAME = 'new';

const UNREADABLE_HINT = 'The task may have been created: check the board.';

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
  const [modifier, enter] = submitKeys();
  return (
    <span className="rumo-new-task-hint">
      <kbd>{modifier}</kbd>
      <kbd>{enter}</kbd>
      creates. {DRAFT_NOTE}
    </span>
  );
}

function Fields(props: {
  readonly options: NewTaskOptions;
  readonly preset: NewTaskPreset | null;
  readonly onCreated: () => void;
  readonly creatingEpic: boolean;
  readonly onCreatingEpic: (creating: boolean) => void;
}): ReactNode {
  const { options, preset, onCreated, creatingEpic, onCreatingEpic } = props;
  const phone = usePhone();
  const [raw, setRaw] = useDraft(DRAFT_NAME);
  const lastDirectory = useLastDirectoryStore();
  const recentIcons = useRecentIcons();
  const [submitting, setSubmitting] = useState(false);
  const { failure, report, clear } = useFailure();
  const [pending, setPending] = useState<NewTaskPreset | null>(preset);
  const form = useMemo(() => ({ ...restoreForm(raw), ...pending }), [raw, pending]);
  const remembered = useMemo(() => lastDirectory?.read() ?? null, [lastDirectory]);
  const { projectId: filtered } = useProjectFilter();
  const projectId = chosenProject(options.projects, form.projectId, filtered);
  const epics = useEpics();
  const { epicId: filteredEpic } = useEpicFilter();
  const [epicPick, setEpicPick] = useState<string | null>(null);
  const epicList = epics?.epics ?? [];
  const epicId =
    epics === null || form.when === 'repeating'
      ? ''
      : chosenEpic(epicList, projectId, epicPick, filteredEpic);
  const epicChoices = epicOptions(epicList, projectId, epicId === '' ? null : epicId, {
    alsoOffer: filteredEpic,
  });
  const epicChoice: EpicChoice | null =
    epics === null ||
    epics.epics === undefined ||
    form.when === 'repeating' ||
    (epicChoices.length < 2 && !epics.canCreate)
      ? null
      : {
          label: epicList.find((epic) => epic.id === epicId)?.label ?? null,
          value: epicId,
          choices: epicChoices,
          entries: epicList,
          ...(epics.canCreate ? { action: newEpicAction(() => onCreatingEpic(true)) } : {}),
          onPick: setEpicPick,
        };
  const createEpic = async (name: string, icon: string | null): Promise<void> => {
    if (epics === null) throw new ServerUnavailable();
    const id = crypto.randomUUID();
    await epics.actions.create({ id, projectId, name, icon });
    setEpicPick(id);
  };
  const projectLabel =
    options.projects.find((project) => project.id === projectId)?.label ?? 'This project';
  const [pickState, setPickState] = useState<{
    readonly projectId: string;
    readonly chips: readonly WaitsChip[];
  }>({ projectId: '', chips: [] });
  const picked = pickState.projectId === projectId ? pickState.chips : [];
  const waitsChoice: WaitsChoice | null =
    options.dependenciesEnabled && form.when !== 'repeating'
      ? {
          chips: picked,
          scope: {
            taskId: null,
            projectId,
            projectLabel,
            epicId: epicId === '' ? null : epicId,
            epicLabel: epicList.find((epic) => epic.id === epicId)?.label ?? null,
          },
          onAdd: (id, title) => setPickState({ projectId, chips: [...picked, { id, title }] }),
          onRemove: (id) =>
            setPickState({ projectId, chips: picked.filter((chip) => chip.id !== id) }),
        }
      : null;
  const runsOn = useRunsOnData(projectId);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    promptRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => () => onCreatingEpic(false), [onCreatingEpic]);

  const candidate: RunsOnValue =
    form.directoryId === null
      ? remembered
      : form.directoryId !== '' && form.machine !== ''
        ? { machine: form.machine, directoryId: form.directoryId }
        : null;
  const place = directoryOf(runsOn.groups, candidate) === null ? null : candidate;
  const offersFollowUps = options.followUpStartEnabled && form.when !== 'repeating';
  const offered = { ...form, startsFollowUps: offersFollowUps && form.startsFollowUps };
  const problems = formProblems(form);
  const canCreate =
    form.prompt.trim() !== '' &&
    Object.keys(problems).length === 0 &&
    !submitting &&
    placeBlock(runsOn, place) === null;

  useEffect(() => {
    setPending(preset);
  }, [preset]);

  const change = (next: Partial<NewTaskForm>): void => {
    const merged = { ...form, ...next };
    const kept = merged.when === 'repeating' ? { ...merged, startsFollowUps: false } : merged;
    setPending(null);
    clear();
    setRaw(isBlankForm(kept) ? '' : JSON.stringify(kept));
  };

  const choosePlace = (value: RunsOnValue): void => {
    if (value === null && form.directoryId === null && place === null) return;
    change({ directoryId: value?.directoryId ?? '', machine: value?.machine ?? '' });
  };

  const submit = async (): Promise<void> => {
    if (!canCreate) return;
    setSubmitting(true);
    clear();
    try {
      const request = await buildCreate(
        options.keys,
        {
          ...offered,
          projectId: sentProject(options.projects, projectId),
          directoryId: place?.directoryId ?? '',
          machine: place?.machine ?? '',
        },
        newTaskId(),
      );
      await options.create({
        ...request,
        ...(epicId === '' ? {} : { epicId }),
        ...(waitsChoice === null || picked.length === 0
          ? {}
          : { waitsFor: picked.map((chip) => chip.id) }),
      });
      if (place !== null) lastDirectory?.write(place);
      setRaw('');
      onCreated();
    } catch (cause) {
      report(
        failureSentence('The task could not be created.', cause, { unreadable: UNREADABLE_HINT }),
      );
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
    if (!isSubmitKey(event) || event.defaultPrevented) return;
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
    <>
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
            <PrioritySegments value={form.priority} onChange={(priority) => change({ priority })} />
            {options.projects.length > 0 ? (
              <>
                <span className="rumo-quick-label">Project</span>
                <div>
                  <ProjectPill
                    projects={options.projects}
                    value={projectId}
                    onChange={(next) => {
                      setEpicPick('');
                      change({ projectId: next, directoryId: null, machine: '' });
                    }}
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
                  onLeave={onCreated}
                />
              </>
            ) : null}
          </div>
          <MoreOptions
            form={offered}
            offersFollowUps={offersFollowUps}
            problems={problems}
            options={options}
            pinnedMachine={place?.machine ?? null}
            epic={epicChoice}
            waits={waitsChoice}
            onChange={change}
          />
        </div>
        <div className="rumo-new-task-foot">
          {phone ? (
            <>
              {create}
              <FormFailure reason={failure?.sentence ?? null} />
              <span className="rumo-new-task-note">{DRAFT_NOTE}</span>
            </>
          ) : (
            <>
              <CreateHint />
              {create}
              <FormFailure reason={failure?.sentence ?? null} />
            </>
          )}
        </div>
      </form>
      <NewEpicDialog
        opened={creatingEpic}
        onClose={() => onCreatingEpic(false)}
        create={createEpic}
      />
    </>
  );
}

function Body(props: {
  readonly preset: NewTaskPreset | null;
  readonly onClose: () => void;
  readonly creatingEpic: boolean;
  readonly onCreatingEpic: (creating: boolean) => void;
}): ReactNode {
  const options = useNewTaskOptions();
  return options === null ? null : (
    <Fields
      options={options}
      preset={props.preset}
      onCreated={props.onClose}
      creatingEpic={props.creatingEpic}
      onCreatingEpic={props.onCreatingEpic}
    />
  );
}

export function NewTaskDialog(props: {
  readonly opened: boolean;
  readonly preset: NewTaskPreset | null;
  readonly onClose: () => void;
}): ReactNode {
  const phone = usePhone();
  const [creatingEpic, setCreatingEpic] = useState(false);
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
      closeOnEscape={!creatingEpic}
      styles={{ inner: { pointerEvents: 'none' }, content: { pointerEvents: 'auto' } }}
    >
      <Body
        preset={props.preset}
        onClose={props.onClose}
        creatingEpic={creatingEpic}
        onCreatingEpic={setCreatingEpic}
      />
    </Modal>
  );
}
