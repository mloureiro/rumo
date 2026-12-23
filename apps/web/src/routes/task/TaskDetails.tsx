import { Anchor, Switch } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import '../../components/chips.css';
import type { OfflineMachine } from '../../components/machines/index.js';
import { RunsOn, type RunsOnValue } from '../../components/runs-on/index.js';
import {
  ArrowDown,
  ArrowUp,
  CaretRight,
  Equals,
  Eye,
  Flame,
  FolderSimple,
  Gauge,
  GitPullRequest,
  Plus,
  SlidersHorizontal,
  Sparkle,
  Tag,
  TreeStructure,
  Warning,
  WifiSlash,
  X,
} from '../../components/icons.js';
import {
  ConfirmDialog,
  DetailPill,
  SaveMark,
  WaitsForControl,
  usePhone,
  type PillOption,
  type SaveMarks,
} from '../../components/index.js';
import {
  EpicGlyph,
  epicOptions,
  loadingEpicOptions,
  NewEpicDialog,
  newEpicAction,
} from '../../epics/index.js';
import { agoText, parseTime } from '../../time/format.js';
import { isOpenProposal } from '../../tasks/card-model.js';
import { DEPENDENCIES_FEATURE, EPICS_FEATURE, FOLLOW_UP_FEATURE } from '../../tasks/task-list.js';
import { PullRequestList, WatchList } from './Attachments.js';
import { ContextBar, useContextUsage } from './ContextBar.js';
import { DetailRow } from './DetailRow.js';
import { FollowUps } from './FollowUps.js';
import {
  DEFAULT_VALUE,
  contextSummary,
  detailsSummary,
  effortOptions,
  followUpsSummary,
  isEffort,
  isPriority,
  labelsSummary,
  laneOptions,
  modelOptions,
  placeTarget,
  priorityOptions,
  pullRequestSummary,
  trimLabel,
} from './details-model.js';
import type { TaskActions, TaskData } from './task-data.js';
import type { TaskView } from './task-model.js';

const ICON = 'var(--rumo-icon-md)';

const CREATOR_LABELS = { user: 'you', agent: 'an agent', intake: 'intake' } as const;
const PRIORITY_ICONS = {
  urgent: Flame,
  high: ArrowUp,
  normal: Equals,
  low: ArrowDown,
} as const;

function Section(props: {
  readonly name: string;
  readonly icon: ReactNode;
  readonly summary: string;
  readonly summaryIcon?: ReactNode;
  readonly count?: number;
  readonly compact: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { name, icon, summary, summaryIcon, count, compact, children } = props;
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  if (!compact) {
    return (
      <section className="rumo-task-section" aria-label={name}>
        <h2 className="rumo-task-section-title">
          {icon}
          {name}
          {count === undefined ? null : <span className="rumo-task-count">{count}</span>}
        </h2>
        {children}
      </section>
    );
  }
  return (
    <section className="rumo-task-section" aria-label={name} data-compact="">
      <button
        type="button"
        className="rumo-task-disclosure"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((current) => !current)}
      >
        {icon}
        <span className="rumo-task-disclosure-name">{name}</span>
        <span className="rumo-task-disclosure-summary">
          {summaryIcon}
          {summary}
        </span>
        <CaretRight
          className="rumo-task-disclosure-caret"
          size="var(--rumo-icon-md)"
          weight="bold"
          aria-hidden="true"
        />
      </button>
      <div id={bodyId} hidden={!open}>
        {open ? children : null}
      </div>
    </section>
  );
}

function LaneField(props: {
  readonly value: string | null;
  readonly disabled: boolean;
  readonly onCommit: (lane: string | null) => void;
}): ReactNode {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === null) return;
    const lane = draft.trim() === '' ? null : draft.trim();
    setDraft(null);
    if (lane !== props.value) props.onCommit(lane);
  };
  return (
    <input
      className="rumo-task-input"
      aria-label="Lane"
      value={draft ?? props.value ?? ''}
      disabled={props.disabled}
      placeholder="Any lane"
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

function LabelsEditor(props: {
  readonly labels: readonly string[];
  readonly marks: SaveMarks;
  readonly actions: TaskActions;
}): ReactNode {
  const { labels, marks, actions } = props;
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const close = (): void => {
    setAdding(false);
    setDraft('');
  };
  const keep = (): void => {
    const label = trimLabel(draft, labels);
    close();
    if (label !== null) void marks.apply('labels', () => actions.setLabels([...labels, label]));
  };
  return (
    <div className="rumo-task-labels">
      <ul className="rumo-chip-list">
        {labels.map((label) => (
          <li key={label} className="rumo-chip">
            <span className="rumo-chip-text" title={label}>
              {label}
            </span>
            <button
              type="button"
              className="rumo-chip-remove"
              aria-label={`Remove label ${label}`}
              onClick={() =>
                void marks.apply('labels', () =>
                  actions.setLabels(labels.filter((entry) => entry !== label)),
                )
              }
            >
              <X size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            </button>
          </li>
        ))}
        <li>
          {adding ? (
            <input
              className="rumo-task-input"
              aria-label="New label"
              value={draft}
              data-autofocus
              autoFocus
              onChange={(event) => setDraft(event.currentTarget.value)}
              onBlur={close}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  keep();
                }
                if (event.key === 'Escape') close();
              }}
            />
          ) : (
            <button type="button" className="rumo-chip-add" onClick={() => setAdding(true)}>
              <Plus size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
              Add
            </button>
          )}
        </li>
      </ul>
      <SaveMark marks={marks} name="labels" />
    </div>
  );
}

export function TaskDetails(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly taskId: string;
  readonly live: boolean;
  readonly compact: boolean;
  readonly projectName: string | null;
  readonly offline: OfflineMachine | null;
  readonly now: number;
}): ReactNode {
  const { view, data, actions, marks, taskId, live, compact, projectName, offline, now } = props;
  const { task } = view;
  const phone = usePhone();
  const usage = useContextUsage(data, taskId, live);
  const [pending, setPending] = useState<RunsOnValue>(null);
  const [asking, setAsking] = useState(false);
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
  const runsOnValue: RunsOnValue =
    task.machine !== null && task.directoryId !== null
      ? { machine: task.machine, directoryId: task.directoryId }
      : null;
  const pathOf = (directoryId: string | null): string | null =>
    directoryId === null
      ? null
      : (data.directories.find((directory) => directory.id === directoryId)?.path ?? null);
  const pinnedPath = pathOf(task.directoryId) ?? view.legacyDirectory;
  const legacyOnly = task.directoryId === null ? view.legacyDirectory : null;

  const place = (value: RunsOnValue): void =>
    void marks.apply('runs-on', () => actions.configure({ place: value }));
  const chooseRunsOn = (next: RunsOnValue): void => {
    const same =
      next?.machine === runsOnValue?.machine && next?.directoryId === runsOnValue?.directoryId;
    if (same) return;
    if (task.sessionId !== null) {
      setPending(next);
      setAsking(true);
      return;
    }
    place(next);
  };

  const followUpCount = view.followUps.length;
  const openProposals = view.followUps.filter(isOpenProposal).length;

  const waitsOffered = data.features.includes(DEPENDENCIES_FEATURE);
  const changeWaits = (ids: readonly string[], refusal: string | null): void => {
    void marks.apply('waits', async () => {
      const outcome = await actions.setWaitsFor(ids);
      if (outcome === 'refused' && refusal !== null) return { failed: refusal };
      return outcome === 'saved';
    });
  };
  const waitsFor = view.dependencies.map(({ id, title }) => ({ id, title }));

  const saving = (name: string): boolean => marks.saving === name;
  const configure = (name: string, change: Parameters<TaskActions['configure']>[0]): void =>
    void marks.apply(name, () => actions.configure(change));

  const created = parseTime(task.createdAt);

  const body = (
    <>
      <DetailRow label="Priority" marks={marks} name="priority">
        <DetailPill
          label="Priority"
          value={task.priority}
          options={priorityOptions()}
          saving={saving('priority')}
          icon={(value) => {
            const Glyph = isPriority(value) ? PRIORITY_ICONS[value] : Equals;
            return (
              <Glyph
                size="var(--rumo-icon-md)"
                weight={value === 'urgent' ? 'fill' : 'bold'}
                data-priority={value}
                aria-hidden="true"
              />
            );
          }}
          tone={(value) => (value === 'urgent' || value === 'high' ? value : undefined)}
          onPick={(value) => {
            if (isPriority(value)) void marks.apply('priority', () => actions.setPriority(value));
          }}
        />
      </DetailRow>
      {projectOptions.length === 0 ? null : (
        <DetailRow label="Project" marks={marks} name="project">
          <DetailPill
            label="Project"
            value={task.projectId}
            options={projectOptions}
            saving={saving('project')}
            icon={() => <FolderSimple size={ICON} weight="bold" aria-hidden="true" />}
            onPick={(value) => void marks.apply('project', () => actions.setProject(value))}
          />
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
      {!waitsOffered ? null : (
        <DetailRow label="Waits for" marks={marks} name="waits">
          <WaitsForControl
            chips={waitsFor}
            busy={saving('waits')}
            scope={{
              taskId: task.id,
              projectId: task.projectId,
              projectLabel: projectName ?? 'this project',
              epicId: view.epicId,
              epicLabel: epicList.find((epic) => epic.id === view.epicId)?.label ?? null,
            }}
            onAdd={(id, title) =>
              changeWaits(
                [...waitsFor.map((entry) => entry.id), id],
                `${title} already waits for this task.`,
              )
            }
            onRemove={(id) =>
              changeWaits(
                waitsFor.map((entry) => entry.id).filter((entry) => entry !== id),
                null,
              )
            }
          />
        </DetailRow>
      )}
      {data.features.includes('directories') ? (
        <DetailRow
          label="Runs on"
          marks={marks}
          name="runs-on"
          note={
            legacyOnly === null ? null : (
              <p className="rumo-task-note rumo-task-path">{legacyOnly}</p>
            )
          }
        >
          <RunsOn
            value={runsOnValue}
            projectId={task.projectId}
            projectLabel={projectName ?? 'this project'}
            keepUnlisted={{ path: pinnedPath }}
            onChange={chooseRunsOn}
          />
        </DetailRow>
      ) : null}
      <DetailRow label="Model" marks={marks} name="model">
        <DetailPill
          label="Model"
          value={task.model ?? DEFAULT_VALUE}
          options={modelOptions(task.model)}
          saving={saving('model')}
          onPick={(value) => configure('model', { model: value === DEFAULT_VALUE ? null : value })}
        />
      </DetailRow>
      <DetailRow label="Effort" marks={marks} name="effort">
        <DetailPill
          label="Effort"
          value={task.effort ?? DEFAULT_VALUE}
          options={effortOptions()}
          saving={saving('effort')}
          onPick={(value) => configure('effort', { effort: isEffort(value) ? value : null })}
        />
      </DetailRow>
      <DetailRow
        label="Lane"
        marks={marks}
        name="lane"
        note={
          running ? (
            <>
              {task.lane === null ? null : (
                <p className="rumo-task-note">Running in lane {task.lane}</p>
              )}
              <p className="rumo-task-note">Locked while the task is running</p>
            </>
          ) : null
        }
      >
        {lanes === null ? (
          <LaneField
            value={task.requestedLane}
            disabled={running}
            onCommit={(lane) => configure('lane', { lane })}
          />
        ) : (
          <DetailPill
            label="Lane"
            value={task.requestedLane ?? DEFAULT_VALUE}
            options={lanes}
            disabled={running}
            saving={saving('lane')}
            onPick={(value) => configure('lane', { lane: value === DEFAULT_VALUE ? null : value })}
          />
        )}
      </DetailRow>
      <DetailRow marks={marks} name="autoDone">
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
      {view.parent === null ? null : (
        <DetailRow label="Follow-up of" marks={marks} name="parent">
          <Anchor inherit component={Link} to={`/tasks/${view.parent.id}`}>
            {view.parent.title}
          </Anchor>
        </DetailRow>
      )}
      <DetailRow label="Origin" marks={marks} name="created">
        <span className="rumo-task-byline">
          Created by {CREATOR_LABELS[task.createdBy]}
          {created === null ? null : `, ${agoText(created, now)}`}
        </span>
      </DetailRow>
    </>
  );

  return (
    <div className="rumo-task-details-body">
      <Section
        name="Details"
        icon={<SlidersHorizontal size={ICON} weight="bold" aria-hidden="true" />}
        summary={detailsSummary(
          task,
          offline,
          waitsOffered ? view.dependencies.filter((dependency) => !dependency.met).length : 0,
        )}
        summaryIcon={
          offline === null ? null : (
            <WifiSlash
              className="rumo-task-offline"
              size="var(--rumo-icon-sm)"
              weight="bold"
              role="img"
              aria-label="offline"
            />
          )
        }
        compact={compact}
      >
        <div className="rumo-task-rows" data-phone={phone ? '' : undefined}>
          {body}
        </div>
      </Section>
      {!data.features.includes(FOLLOW_UP_FEATURE) && followUpCount === 0 ? null : (
        <Section
          name="Follow-ups"
          icon={<TreeStructure size={ICON} weight="bold" aria-hidden="true" />}
          summary={followUpsSummary(followUpCount, openProposals, view.startsFollowUps === true)}
          summaryIcon={
            openProposals === 0 ? null : (
              <Sparkle
                className="rumo-followups-sparkle"
                size="var(--rumo-icon-sm)"
                weight="fill"
                aria-hidden="true"
              />
            )
          }
          {...(followUpCount === 0 ? {} : { count: followUpCount })}
          compact={compact}
        >
          <FollowUps view={view} data={data} actions={actions} marks={marks} />
        </Section>
      )}
      {view.prs.length === 0 ? null : (
        <Section
          name="Pull requests"
          icon={<GitPullRequest size={ICON} weight="bold" aria-hidden="true" />}
          summary={pullRequestSummary(view.prs)}
          count={view.prs.length}
          compact={compact}
        >
          <PullRequestList prs={view.prs} actions={actions} />
        </Section>
      )}
      <Section
        name="Labels"
        icon={<Tag size={ICON} weight="bold" aria-hidden="true" />}
        summary={labelsSummary(view.labels)}
        compact={compact}
      >
        <LabelsEditor labels={view.labels} marks={marks} actions={actions} />
      </Section>
      {view.watches.length === 0 ? null : (
        <Section
          name="Watches"
          icon={<Eye size={ICON} weight="bold" aria-hidden="true" />}
          summary={String(view.watches.length)}
          count={view.watches.length}
          compact={compact}
        >
          <WatchList watches={view.watches} actions={actions} />
        </Section>
      )}
      {usage === null ? null : (
        <Section
          name="Context"
          icon={<Gauge size={ICON} weight="bold" aria-hidden="true" />}
          summary={contextSummary(usage)}
          compact={compact}
        >
          <ContextBar usage={usage} />
        </Section>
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
      <ConfirmDialog
        opened={asking}
        title="Change where it runs"
        onClose={() => setAsking(false)}
        confirmLabel="Drop session and change"
        confirmIcon={<Warning size={ICON} weight="bold" aria-hidden="true" />}
        onConfirm={() => {
          setAsking(false);
          place(pending);
        }}
      >
        This task has a session on {task.machine ?? 'a machine'}. Running it on{' '}
        {placeTarget(pending?.machine ?? null, pathOf(pending?.directoryId ?? null))} drops that
        session: the next run starts fresh there.
      </ConfirmDialog>
    </div>
  );
}
