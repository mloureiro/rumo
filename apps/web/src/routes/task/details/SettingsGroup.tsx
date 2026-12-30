import { Switch } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import type { OfflineMachine } from '../../../components/machines/index.js';
import { FolderSimple } from '../../../components/icons.js';
import {
  DetailPill,
  optionLabel,
  PriorityPill,
  SaveMark,
  type PillOption,
  type SaveMarks,
} from '../../../components/index.js';
import {
  EpicGlyph,
  epicOptions,
  loadingEpicOptions,
  NewEpicDialog,
  newEpicAction,
  rootOf,
} from '../../../epics/index.js';
import { CLAUDE_DEFAULT } from '../../../run-defaults/index.js';
import { EntityGlyph } from '../../../components/IconGlyph.js';
import { STARTS_FOLLOW_UPS_LABEL } from '../../../new-task/StartsFollowUpsSwitch.js';
import { isOpenProposal } from '../../../tasks/card-model.js';
import { EPICS_FEATURE, useTaskList } from '../../../tasks/task-list.js';
import { DetailRow } from '../DetailRow.js';
import {
  AGENT_LOCK,
  ANY_LANE,
  DEFAULT_AGENT,
  DEFAULT_VALUE,
  UNREADABLE_AGENT,
  effortOptions,
  isEffort,
  lockLine,
  modelOptions,
  settingsLocks,
  type LockedField,
} from '../details-model.js';
import type { TaskActions, TaskData } from '../task-data.js';
import { UNREADABLE_LABELS, type TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';
import { LabelsEditor } from './LabelsEditor.js';
import { LaneField } from './LaneField.js';
import { LockedValue } from './LockedValue.js';
import { LockMark } from './LockMark.js';
import { PlaceRow, type LastRun } from './PlaceRow.js';

const ICON = 'var(--rumo-icon-md)';
const NO_EFFORT = `${CLAUDE_DEFAULT} effort`;
const FOLLOW_UPS_MARK = 'followUps';
const STARTS_ALONE = 'They start without you.';
const ALSO_STARTS = 'Turning it on starts the proposals here too.';
const CHOSEN_NOTE = 'apply when chosen';
const ROOT_NOTE = '(root)';
const NEXT_RUN_NOTE = 'model, effort: next run';

export function SettingsGroup(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly projectName: string | null;
  readonly offline: OfflineMachine | null;
  readonly lastRun: LastRun | null;
  readonly now: number;
}): ReactNode {
  const { view, data, actions, marks, projectName, offline } = props;
  const { task } = view;
  const cards = useTaskList().tasks.data;
  const [creatingEpic, setCreatingEpic] = useState(false);
  const [epicNote, setEpicNote] = useState('');

  const projectOptions: PillOption[] = data.projects
    .filter((project) => !project.archived || project.id === task.projectId)
    .map((project) => ({
      value: project.id,
      label: project.archived ? `${project.name} · archived` : project.name,
    }));
  if (
    projectOptions.length > 0 &&
    !projectOptions.some((option) => option.value === task.projectId)
  ) {
    projectOptions.unshift({ value: task.projectId, label: 'Unknown project' });
  }
  const epicsOffered =
    data.features.includes(EPICS_FEATURE) && !(data.epics === undefined && data.epicsFailed);
  const epicList = data.epics ?? [];
  const isRoot =
    view.epicId !== null &&
    cards !== undefined &&
    rootOf(
      [...cards, { task: { ...task, epicId: view.epicId } }],
      epicList.find((epic) => epic.id === view.epicId) ?? { id: view.epicId, rootTaskId: null },
    )?.task.id === task.id;
  const epicsLoading = data.epics === undefined;
  const projectGlyph = (id: string): ReactNode => (
    <EntityGlyph
      value={data.projects.find((project) => project.id === id)?.icon ?? null}
      fallback={<FolderSimple size={ICON} weight="bold" aria-hidden="true" />}
    />
  );
  const running = task.status === 'running';
  const modelChoices = modelOptions(task.model);
  const placeOffered = data.features.includes('directories');

  const locks = settingsLocks(task).filter(
    ({ field }) =>
      (field !== 'project' || projectOptions.length > 0) && (field !== 'place' || placeOffered),
  );
  const reasonOf = (field: LockedField): string | undefined =>
    locks.find((lock) => lock.field === field)?.reason;
  const lockText = lockLine(locks);

  const saving = (name: string): boolean => marks.saving === name;
  const configure = (name: string, change: Parameters<TaskActions['configure']>[0]): void =>
    void marks.apply(name, () => actions.configure(change));
  const { startsFollowUps } = view;

  return (
    <DetailsGroup
      name="Details"
      region={false}
      note={running || task.status === 'waiting' ? NEXT_RUN_NOTE : CHOSEN_NOTE}
    >
      {lockText === null ? null : (
        <p className="rumo-details-lock-line">
          <LockMark />
          <span>{lockText}</span>
        </p>
      )}
      <div className="rumo-details-rows">
        {projectOptions.length === 0 ? null : (
          <DetailRow label="Project" marks={marks} name="project">
            {reasonOf('project') === undefined ? (
              <DetailPill
                label="Project"
                value={task.projectId}
                options={projectOptions}
                saving={saving('project')}
                icon={projectGlyph}
                onPick={(value) => void marks.apply('project', () => actions.setProject(value))}
              />
            ) : (
              <LockedValue reason={reasonOf('project')} icon={projectGlyph(task.projectId)}>
                {projectOptions.find((option) => option.value === task.projectId)?.label}
              </LockedValue>
            )}
          </DetailRow>
        )}
        {!epicsOffered ? null : (
          <DetailRow label="Epic" marks={marks} name="epic">
            <DetailPill
              label="Epic"
              value={view.epicId ?? DEFAULT_VALUE}
              options={
                epicsLoading
                  ? loadingEpicOptions(view.epicId)
                  : epicOptions(epicList, task.projectId, view.epicId, {
                      pending: data.epicsFetching || saving('epic'),
                    })
              }
              disabled={epicsLoading}
              saving={saving('epic')}
              note={isRoot && !epicsLoading ? ROOT_NOTE : undefined}
              icon={(value) =>
                value === DEFAULT_VALUE ? null : (
                  <EpicGlyph epic={epicList.find((epic) => epic.id === value)} />
                )
              }
              action={newEpicAction(() => {
                setEpicNote(
                  view.epicId === null
                    ? 'This task and its follow-ups join it.'
                    : 'This task and its follow-ups move to it.',
                );
                setCreatingEpic(true);
              })}
              onPick={(value) =>
                void marks.apply('epic', () =>
                  actions.setEpic(value === DEFAULT_VALUE ? null : value),
                )
              }
            />
          </DetailRow>
        )}
        <DetailRow label="Model" marks={marks} name="model">
          <span
            className="rumo-details-model"
            data-model-unset={task.model === null ? '' : undefined}
            data-effort-unset={task.effort === null ? '' : undefined}
            title={optionLabel(modelChoices, task.model ?? DEFAULT_VALUE)}
          >
            <DetailPill
              label="Model"
              value={task.model ?? DEFAULT_VALUE}
              options={modelChoices}
              saving={saving('model')}
              onPick={(value) =>
                configure('model', { model: value === DEFAULT_VALUE ? null : value })
              }
            />
          </span>
          <DetailPill
            label="Effort"
            value={task.effort ?? DEFAULT_VALUE}
            options={effortOptions(NO_EFFORT)}
            saving={saving('effort')}
            onPick={(value) => configure('effort', { effort: isEffort(value) ? value : null })}
          />
          <SaveMark marks={marks} name="effort" />
        </DetailRow>
        {placeOffered ? (
          <PlaceRow
            view={view}
            data={data}
            actions={actions}
            marks={marks}
            projectName={projectName}
            offline={offline}
            lastRun={props.lastRun}
            now={props.now}
            lockedReason={reasonOf('place')}
          />
        ) : null}
        <DetailRow label="Priority" marks={marks} name="priority">
          <PriorityPill
            value={task.priority}
            saving={saving('priority')}
            onPick={(priority) => void marks.apply('priority', () => actions.setPriority(priority))}
          />
        </DetailRow>
        <DetailRow label="Lane" marks={marks} name="lane">
          {reasonOf('lane') === undefined ? (
            <LaneField
              value={task.requestedLane}
              machine={task.machine}
              lanesByMachine={data.lanesByMachine}
              saving={saving('lane')}
              onCommit={(lane) => configure('lane', { lane })}
            />
          ) : (
            <LockedValue reason={reasonOf('lane')}>
              {task.requestedLane ?? ANY_LANE}
              {task.lane === null ? null : ` · running in ${task.lane}`}
            </LockedValue>
          )}
        </DetailRow>
        <DetailRow label="Agent" marks={marks} name="agent">
          <LockedValue reason={AGENT_LOCK}>
            {task.agent === null || task.agent === undefined
              ? DEFAULT_AGENT
              : (view.agent ?? UNREADABLE_AGENT)}
            <span className="rumo-task-hidden">, {AGENT_LOCK}</span>
          </LockedValue>
        </DetailRow>
        <DetailRow label="Auto-done" marks={marks} name="autoDone">
          <Switch
            className="rumo-task-switch"
            withThumbIndicator={false}
            label="Agent may mark it done"
            checked={task.autoDone}
            aria-disabled={saving('autoDone') ? true : undefined}
            onChange={(event) => {
              if (saving('autoDone')) return;
              configure('autoDone', { autoDone: event.currentTarget.checked });
            }}
          />
        </DetailRow>
        {startsFollowUps === undefined ? null : (
          <DetailRow label="Follow-ups" marks={marks} name={FOLLOW_UPS_MARK}>
            <Switch
              className="rumo-task-switch"
              withThumbIndicator={false}
              aria-label={STARTS_FOLLOW_UPS_LABEL}
              label={
                <>
                  Agent may start its <span className="rumo-details-unbroken">follow-ups</span>
                </>
              }
              description={
                !startsFollowUps && view.followUps.some(isOpenProposal)
                  ? `${STARTS_ALONE} ${ALSO_STARTS}`
                  : STARTS_ALONE
              }
              checked={startsFollowUps}
              aria-disabled={saving(FOLLOW_UPS_MARK) ? true : undefined}
              onChange={(event) => {
                if (saving(FOLLOW_UPS_MARK)) return;
                configure(FOLLOW_UPS_MARK, { startsFollowUps: event.currentTarget.checked });
              }}
            />
          </DetailRow>
        )}
        <DetailRow label="Labels" marks={marks} name="labelsRow">
          <section className="rumo-details-labels" aria-label="Labels">
            {view.alerts.includes(UNREADABLE_LABELS) ? (
              <span className="rumo-task-unreadable">{UNREADABLE_LABELS}</span>
            ) : (
              <LabelsEditor labels={view.labels} marks={marks} actions={actions} />
            )}
          </section>
        </DetailRow>
      </div>
      <NewEpicDialog
        opened={creatingEpic}
        project={data.projects.find((project) => project.id === task.projectId)?.name}
        onClose={() => setCreatingEpic(false)}
        note={epicNote}
        create={async (id, name, icon) => {
          await actions.createEpic(id, name, icon);
          void marks.apply('epic', async () => true);
        }}
      />
    </DetailsGroup>
  );
}
