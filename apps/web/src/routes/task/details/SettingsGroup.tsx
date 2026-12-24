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
} from '../../../epics/index.js';
import {
  STARTS_FOLLOW_UPS_DESCRIPTION,
  STARTS_FOLLOW_UPS_LABEL,
} from '../../../new-task/StartsFollowUpsSwitch.js';
import { isOpenProposal } from '../../../tasks/card-model.js';
import { EPICS_FEATURE } from '../../../tasks/task-list.js';
import { DetailRow } from '../DetailRow.js';
import {
  ANY_LANE,
  DEFAULT_AGENT,
  DEFAULT_VALUE,
  UNREADABLE_AGENT,
  effortOptions,
  isEffort,
  laneOptions,
  lockLine,
  modelOptions,
  settingsLocks,
  type LockedField,
} from '../details-model.js';
import type { TaskActions, TaskData } from '../task-data.js';
import type { TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';
import { LabelsEditor } from './LabelsEditor.js';
import { LaneField } from './LaneField.js';
import { LockedValue } from './LockedValue.js';
import { LockMark } from './LockMark.js';
import { PlaceRow } from './PlaceRow.js';

const ICON = 'var(--rumo-icon-md)';
const FOLLOW_UPS_MARK = 'followUps';
const ALSO_STARTS = 'Turning it on also starts the proposals already under this task.';
const NEXT_RUN_NOTE = 'Model and Effort apply at the next run.';

export function SettingsGroup(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly phone: boolean;
  readonly projectName: string | null;
  readonly offline: OfflineMachine | null;
}): ReactNode {
  const { view, data, actions, marks, phone, projectName, offline } = props;
  const { task } = view;
  const [creatingEpic, setCreatingEpic] = useState(false);
  const [epicNote, setEpicNote] = useState('');

  const projectOptions: PillOption[] = data.projects.map((project) => ({
    value: project.id,
    label: project.name,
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
  const epicsLoading = data.epics === undefined;
  const lanes = laneOptions(data.lanesByMachine, task.machine, task.requestedLane);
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
      name="Settings"
      {...(running || task.status === 'waiting' ? { note: NEXT_RUN_NOTE } : {})}
    >
      <div className="rumo-task-rows" data-phone={phone ? '' : undefined}>
        <DetailRow label="Priority" marks={marks} name="priority">
          <PriorityPill
            value={task.priority}
            saving={saving('priority')}
            onPick={(priority) => void marks.apply('priority', () => actions.setPriority(priority))}
          />
        </DetailRow>
        {projectOptions.length === 0 ? null : (
          <DetailRow label="Project" marks={marks} name="project">
            {reasonOf('project') === undefined ? (
              <DetailPill
                label="Project"
                value={task.projectId}
                options={projectOptions}
                saving={saving('project')}
                icon={() => <FolderSimple size={ICON} weight="bold" aria-hidden="true" />}
                onPick={(value) => void marks.apply('project', () => actions.setProject(value))}
              />
            ) : (
              <LockedValue
                reason={reasonOf('project')}
                icon={<FolderSimple size={ICON} weight="bold" aria-hidden="true" />}
              >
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
              icon={(value) => <EpicGlyph epic={epicList.find((epic) => epic.id === value)} />}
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
        {placeOffered ? (
          <PlaceRow
            view={view}
            data={data}
            actions={actions}
            marks={marks}
            projectName={projectName}
            offline={offline}
            lockedReason={reasonOf('place')}
          />
        ) : null}
        <DetailRow label="Model" marks={marks} name="model">
          <span
            className="rumo-details-model"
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
            options={effortOptions()}
            saving={saving('effort')}
            onPick={(value) => configure('effort', { effort: isEffort(value) ? value : null })}
          />
          <SaveMark marks={marks} name="effort" />
        </DetailRow>
        <DetailRow label="Agent" marks={marks} name="agent">
          <LockedValue reason={reasonOf('agent')}>
            {task.agent === null || task.agent === undefined
              ? DEFAULT_AGENT
              : (view.agent ?? UNREADABLE_AGENT)}
          </LockedValue>
        </DetailRow>
        <DetailRow
          label="Lane"
          marks={marks}
          name="lane"
          note={
            running && task.lane !== null ? (
              <p className="rumo-task-note">Running in lane {task.lane}</p>
            ) : null
          }
        >
          {reasonOf('lane') !== undefined ? (
            <LockedValue reason={reasonOf('lane')}>{task.requestedLane ?? ANY_LANE}</LockedValue>
          ) : lanes === null ? (
            <LaneField
              value={task.requestedLane}
              onCommit={(lane) => configure('lane', { lane })}
            />
          ) : (
            <DetailPill
              label="Lane"
              value={task.requestedLane ?? DEFAULT_VALUE}
              options={lanes}
              saving={saving('lane')}
              onPick={(value) =>
                configure('lane', { lane: value === DEFAULT_VALUE ? null : value })
              }
            />
          )}
        </DetailRow>
        <DetailRow label="Auto-done" marks={marks} name="autoDone">
          <Switch
            className="rumo-task-switch"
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
              aria-label={STARTS_FOLLOW_UPS_LABEL}
              label={STARTS_FOLLOW_UPS_LABEL}
              description={
                !startsFollowUps && view.followUps.some(isOpenProposal)
                  ? `${STARTS_FOLLOW_UPS_DESCRIPTION} ${ALSO_STARTS}`
                  : STARTS_FOLLOW_UPS_DESCRIPTION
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
            <LabelsEditor labels={view.labels} marks={marks} actions={actions} />
          </section>
        </DetailRow>
      </div>
      {lockText === null ? null : (
        <p className="rumo-details-lock-line">
          <LockMark />
          <span>{lockText}</span>
        </p>
      )}
      <NewEpicDialog
        opened={creatingEpic}
        onClose={() => setCreatingEpic(false)}
        note={epicNote}
        create={async (name, icon) => {
          await actions.createEpic(name, icon);
          void marks.apply('epic', async () => true);
        }}
      />
    </DetailsGroup>
  );
}
