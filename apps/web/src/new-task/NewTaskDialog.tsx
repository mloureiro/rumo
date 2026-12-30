import { Modal } from '@mantine/core';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import { usePhone } from '../components/layout-tier.js';
import { dialogPortal } from '../components/PageStart.js';
import { isSubmitKey } from '../components/platform.js';
import {
  directoryOf,
  placeBlock,
  useRunsOnData,
  type OfflineRule,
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
import {
  resolveRunDefaults,
  useRunDefaults,
  type RunDefaults,
  type RunDefaultsData,
} from '../run-defaults/index.js';
import { ServerUnavailable } from '../transport/client.js';
import { FirstRow } from './FirstRow.js';
import { Footer } from './Footer.js';
import { type WaitsChip, useSilentReason, useViewportInset } from '../components/index.js';
import { MoreOptions, type EpicChoice, type WaitsChoice } from './MoreOptions.js';
import { useNewTaskOptions, type NewTaskOptions, type ProjectOption } from './new-task-data.js';
import {
  buildCreate,
  chosenEpic,
  createReason,
  formProblems,
  isBlankForm,
  restoreForm,
  skillsFor,
  withoutUnresolvedNone,
  type NewTaskForm,
  type NewTaskPreset,
  type WhenKind,
} from './new-task-model.js';
import './new-task.css';
import { PromptField } from './PromptField.js';
import { TitleRow } from './TitleRow.js';
import { RepeatFields } from './RepeatFields.js';
import { useCreateTask } from './use-create-task.js';

const DRAFT_NAME = 'new';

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

const OFFLINE_RULES: Record<WhenKind, OfflineRule | undefined> = {
  now: 'blocks',
  later: 'waits',
  repeating: 'waits',
  backlog: undefined,
};

const sentProject = (projects: readonly ProjectOption[], projectId: string): string =>
  projects.find((project) => project.isDefault)?.id === projectId ? '' : projectId;

const NO_DEFAULTS: RunDefaults = { model: null, effort: null };

function appliedDefaults(data: RunDefaultsData | null, projectId: string): RunDefaults | undefined {
  if (data?.offered !== true) return NO_DEFAULTS;
  return data.defaults === undefined ? undefined : resolveRunDefaults(data.defaults, projectId);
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
  const { submitting, failure, clearFailure, editDraft, emptyDraft, submit } = useCreateTask({
    noun: 'task',
    draftName: DRAFT_NAME,
    clearDraft: () => setRaw(''),
    onDone: onCreated,
  });
  const [pending, setPending] = useState<NewTaskPreset | null>(preset);
  const held = useMemo(() => ({ ...restoreForm(raw), ...pending }), [raw, pending]);
  const remembered = useMemo(() => lastDirectory?.read() ?? null, [lastDirectory]);
  const { projectId: filtered } = useProjectFilter();
  const projectId = chosenProject(options.projects, held.projectId, filtered);
  const runDefaults = useRunDefaults();
  const applied = appliedDefaults(runDefaults, projectId);
  const form = withoutUnresolvedNone(held, applied);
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
  const pickEpic = (next: string): void => {
    editDraft();
    setEpicPick(next);
  };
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
          onPick: pickEpic,
        };
  const createEpic = async (id: string, name: string, icon: string | null): Promise<void> => {
    if (epics === null) throw new ServerUnavailable();
    await epics.actions.create({ id, projectId, name, icon });
    pickEpic(id);
  };
  const projectLabel =
    options.projects.find((project) => project.id === projectId)?.label ?? 'This project';
  const [pickState, setPickState] = useState<{
    readonly projectId: string;
    readonly chips: readonly WaitsChip[];
  }>({ projectId: '', chips: [] });
  const picked = pickState.projectId === projectId ? pickState.chips : [];
  const pickWaits = (chips: readonly WaitsChip[]): void => {
    editDraft();
    setPickState({ projectId, chips });
  };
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
          onAdd: (id, title) => pickWaits([...picked, { id, title }]),
          onRemove: (id) => pickWaits(picked.filter((chip) => chip.id !== id)),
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
  const found = directoryOf(runsOn.groups, candidate);
  const place = found === null || found.group.refused !== undefined ? null : candidate;
  const { bottom: keyboard } = useViewportInset();
  const offersFollowUps = options.followUpStartEnabled && form.when !== 'repeating';
  const offered = { ...form, startsFollowUps: offersFollowUps && form.startsFollowUps };
  const problems = formProblems(form);
  const offlineRule = OFFLINE_RULES[form.when];
  const reason = createReason(form, problems, {
    block: placeBlock(runsOn, place),
    holderOffline:
      place === null && offlineRule === 'blocks' && runsOn.offline?.kind === 'holder-offline',
    project: projectLabel,
  });
  const silent = useSilentReason('Create task');
  const canCreate = silent === null && reason === null && !submitting;
  const skills = skillsFor(options.catalogs, runsOn.groups, place);

  useEffect(() => {
    setPending(preset);
  }, [preset]);

  const change = (next: Partial<NewTaskForm>): void => {
    const merged = { ...form, ...next };
    const kept = merged.when === 'repeating' ? { ...merged, startsFollowUps: false } : merged;
    setPending(null);
    clearFailure();
    const blank = isBlankForm(kept);
    if (blank) emptyDraft();
    else editDraft();
    setRaw(blank ? '' : JSON.stringify(kept));
  };

  const choosePlace = (value: RunsOnValue): void => {
    if (value === null && form.directoryId === null && place === null) return;
    change({ directoryId: value?.directoryId ?? '', machine: value?.machine ?? '' });
  };

  const create = async (): Promise<void> => {
    if (!canCreate) return;
    const shown = JSON.stringify({
      ...form,
      projectId:
        form.projectId === projectId ? projectId : sentProject(options.projects, projectId),
    });
    if (shown !== raw) {
      editDraft();
      setRaw(shown);
    }
    await submit(
      async (id) => {
        const request = {
          ...(await buildCreate(
            options.keys,
            {
              ...offered,
              projectId: sentProject(options.projects, projectId),
              directoryId: place?.directoryId ?? '',
              machine: place?.machine ?? '',
            },
            id,
          )),
          ...(epicId === '' ? {} : { epicId }),
          ...(waitsChoice === null || picked.length === 0
            ? {}
            : { waitsFor: picked.map((chip) => chip.id) }),
        };
        return { sent: request, answer: await options.create(request) };
      },
      () => {
        if (place !== null) lastDirectory?.write(place);
      },
    );
  };

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    void create();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (!isSubmitKey(event) || event.defaultPrevented) return;
    event.preventDefault();
    void create();
  };

  return (
    <>
      <form
        className="rumo-new-task"
        data-phone={phone ? '' : undefined}
        style={phone ? { paddingBottom: keyboard } : undefined}
        onSubmit={onSubmit}
        onKeyDown={onKeyDown}
      >
        <div className="rumo-new-task-fields">
          <PromptField
            field={promptRef}
            value={form.prompt}
            skills={skills}
            onChange={(prompt) => change({ prompt })}
          />
          <TitleRow
            icon={form.icon}
            recentIcons={recentIcons.icons}
            title={form.title}
            prompt={form.prompt}
            onIcon={(icon) => {
              change({ icon });
              recentIcons.record(icon);
            }}
            onTitle={(title) => change({ title })}
          />
          <FirstRow
            priority={form.priority}
            onPriority={(priority) => change({ priority })}
            projects={options.projects}
            projectId={projectId}
            onProject={(next) => {
              setEpicPick('');
              const settled = withoutUnresolvedNone(form, appliedDefaults(runDefaults, next));
              change({
                projectId: next,
                directoryId: null,
                machine: '',
                model: settled.model,
                effort: settled.effort,
              });
            }}
            place={
              options.directoriesEnabled
                ? {
                    value: candidate,
                    projectLabel,
                    offlineRule,
                    onChange: choosePlace,
                    onLeave: onCreated,
                  }
                : null
            }
          />
          {form.when === 'repeating' ? (
            <RepeatFields
              form={form}
              problems={problems}
              schedules={options.schedules}
              onChange={change}
            />
          ) : null}
          <MoreOptions
            form={offered}
            offersFollowUps={offersFollowUps}
            problems={problems}
            options={options}
            pinnedMachine={place?.machine ?? null}
            applied={applied ?? NO_DEFAULTS}
            epic={epicChoice}
            waits={waitsChoice}
            onChange={change}
          />
          <p className="rumo-new-task-note">{DRAFT_NOTE}</p>
        </div>
        <Footer
          phone={phone}
          form={form}
          problems={problems}
          waitsFor={waitsChoice === null ? 0 : waitsChoice.chips.length}
          reason={reason}
          submitting={submitting}
          failure={failure}
          silent={silent}
          onChange={change}
          onCancel={onCreated}
        />
      </form>
      <NewEpicDialog
        opened={creatingEpic}
        project={options.projects.find((project) => project.id === projectId)?.label}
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
      fullScreen={phone}
      withCloseButton={phone}
      {...(phone ? {} : { size: 760, yOffset: '4vh' })}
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
      overlayProps={{ backgroundOpacity: 0.38 }}
      closeOnEscape={!creatingEpic}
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
