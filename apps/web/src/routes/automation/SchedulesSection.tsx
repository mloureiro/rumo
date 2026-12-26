import { Button } from '@mantine/core';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import {
  CalendarDots,
  CaretDown,
  CaretRight,
  Clock,
  Desktop,
  FolderOpen,
  PencilSimple,
  Pause,
  Play,
  Plus,
  Shuffle,
  Trash,
  WifiSlash,
} from '../../components/icons.js';
import {
  FormFailure,
  LoadFailed,
  LoadingShape,
  PriorityBadge,
  StatusBadge,
  failureSentence,
  loadFailed,
  useFailure,
  useNewTask,
} from '../../components/index.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import type { PresentMachine } from '../../components/machines/index.js';
import { offlineMachine } from '../../components/machines/pinned-offline.js';
import type { ProjectEntry } from '../../projects/index.js';
import { modelOptions, titled } from '../task/details-model.js';
import { directoryOf, useRunsOnData } from '../../components/runs-on/index.js';
import { notOffered } from '../../servers/index.js';
import { useTaskList } from '../../tasks/task-list.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { inText, parseTime } from '../../time/format.js';
import { taskNote } from '../task-note.js';
import type { ScheduleGroup } from './automation-model.js';
import { scheduleCount } from './automation-model.js';
import { DeleteScheduleDialog } from './DeleteScheduleDialog.js';
import { ScheduleEditDialog } from './ScheduleEditDialog.js';
import type { SchedulesData } from './schedule-data.js';
import { endTexts, placeOf, repeatText, type ScheduleView } from './schedule-model.js';

export const NO_SCHEDULES = 'There are no schedules.';
export const noSchedulesIn = (project: string): string =>
  `No schedules in ${project}. A schedule repeats a task you wrote. Create one with New task and Repeating.`;
export const UNREADABLE_PROMPT = 'The prompt cannot be read here.';
export const SCHEDULES_UNAVAILABLE = notOffered('schedules');

const ICON = 'var(--rumo-icon-md)';
const TASKS_FAILED = 'The tasks could not be loaded.';

function MachineEnd(props: {
  readonly machine: string | null;
  readonly info: PresentMachine | undefined;
}): ReactNode {
  const { machine, info } = props;
  if (machine === null) {
    return (
      <span className="rumo-auto-machine">
        <Shuffle size={ICON} weight="bold" aria-hidden="true" />
        Any machine
      </span>
    );
  }
  if (info?.online === false) {
    return (
      <span className="rumo-auto-machine" data-offline="">
        <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
        {machine} offline
      </span>
    );
  }
  return (
    <span className="rumo-auto-machine">
      <Desktop size={ICON} weight="bold" aria-hidden="true" />
      {machine}
    </span>
  );
}

function ScheduleRow(props: {
  readonly view: ScheduleView;
  readonly listed: readonly ScheduleView[];
  readonly project: string | null;
  readonly now: number;
  readonly showMachine: boolean;
  readonly info: PresentMachine | undefined;
  readonly path: string | null;
  readonly tasks: readonly BoardCard[];
  readonly noteOf: (card: BoardCard) => string | null;
  readonly tasksFailed: boolean;
  readonly onRetryTasks: () => void;
  readonly failure: string | null;
  readonly onPause: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}): ReactNode {
  const { view, now } = props;
  const { wire } = view;
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const next = inText(parseTime(wire.nextRunAt) ?? 0, now);
  const ends = endTexts(wire);
  const limits = [
    ...(wire.maxConcurrent === null ? [] : [`Max at once: ${wire.maxConcurrent}`]),
    ...(wire.model === null
      ? []
      : [`Model: ${modelOptions(wire.model).find(({ value }) => value === wire.model)?.label}`]),
    ...(wire.effort === null ? [] : [`Effort: ${titled(wire.effort)}`]),
    ...(wire.autoDone ? ['Auto-done'] : []),
  ];
  const current = props.tasks.some((card) => card.task.id === wire.occurrenceTaskId)
    ? null
    : wire.occurrenceTaskId;
  return (
    <li className="rumo-auto-row">
      <div className="rumo-auto-main">
        <div className="rumo-auto-title">
          <button
            type="button"
            className="rumo-feed-toggle"
            aria-expanded={open}
            aria-controls={open ? regionId : undefined}
            aria-label={`${open ? 'Hide' : 'Show'} details of ${view.title}`}
            onClick={() => setOpen((current) => !current)}
          >
            {open ? (
              <CaretDown size={ICON} weight="bold" aria-hidden="true" />
            ) : (
              <CaretRight size={ICON} weight="bold" aria-hidden="true" />
            )}
            <EntityGlyph value={view.icon} />
            <span className="rumo-auto-name">{view.title}</span>
          </button>
          <PriorityBadge priority={wire.priority} />
          {wire.paused ? <StatusBadge status="paused" /> : null}
          {wire.ended ? <StatusBadge status="ended" /> : null}
          {props.project === null ? null : (
            <span className="rumo-auto-project">{props.project}</span>
          )}
        </div>
        <div className="rumo-auto-meta">
          <span className="rumo-auto-rule">
            {repeatText(wire, props.listed)}
            {ends.map((end) => (
              <span key={end} className="rumo-auto-end">
                {end}
              </span>
            ))}
          </span>
          {next === null || wire.paused || wire.ended ? null : (
            <span className="rumo-auto-next">
              <Clock size={ICON} weight="bold" aria-hidden="true" />
              <span>
                <span className="rumo-auto-next-word">Next run </span>
                {next}
              </span>
            </span>
          )}
          {props.path === null ? null : (
            <span className="rumo-auto-path">
              <FolderOpen size={ICON} weight="bold" aria-hidden="true" />
              {props.path.split(/(?<=\/)/).map((part, at) => (
                <Fragment key={at}>
                  {part}
                  <wbr />
                </Fragment>
              ))}
            </span>
          )}
        </div>
      </div>
      {props.showMachine ? <MachineEnd machine={wire.machine} info={props.info} /> : null}
      <div className="rumo-auto-actions">
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
          leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`Delete ${view.title}`}
          data-delete={wire.id}
          onClick={props.onDelete}
        >
          Delete
        </Button>
        <Button
          variant="default"
          leftSection={<PencilSimple size={ICON} weight="bold" aria-hidden="true" />}
          aria-label={`Edit ${view.title}`}
          onClick={props.onEdit}
        >
          Edit
        </Button>
        <Button
          variant="default"
          leftSection={
            wire.paused ? (
              <Play size={ICON} weight="bold" aria-hidden="true" />
            ) : (
              <Pause size={ICON} weight="bold" aria-hidden="true" />
            )
          }
          aria-label={`${wire.paused ? 'Resume' : 'Pause'} ${view.title}`}
          onClick={props.onPause}
        >
          {wire.paused ? 'Resume' : 'Pause'}
        </Button>
      </div>
      <FormFailure reason={props.failure} />
      {open ? (
        <div
          id={regionId}
          role="region"
          aria-label={`Details of ${view.title}`}
          className="rumo-auto-detail"
        >
          {current === null ? null : (
            <Link to={`/tasks/${current}`} className="rumo-run-link">
              Current task
            </Link>
          )}
          {props.tasksFailed ? (
            <LoadFailed onRetry={props.onRetryTasks}>{TASKS_FAILED}</LoadFailed>
          ) : null}
          {props.tasks.length === 0 ? null : (
            <>
              <span className="rumo-auto-detail-label">Tasks</span>
              <ul className="rumo-auto-tasks" aria-label={`Tasks of ${view.title}`}>
                {props.tasks.map((card) => (
                  <li key={card.task.id}>
                    <StatusBadge status={card.task.status} />
                    <Link to={`/tasks/${card.task.id}`} className="rumo-run-link">
                      {card.title}
                    </Link>
                    <span className="rumo-auto-task-note">{props.noteOf(card)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {limits.length === 0 ? null : (
            <p className="rumo-auto-limits">
              {limits.map((limit) => (
                <span key={limit}>{limit}</span>
              ))}
            </p>
          )}
          <span className="rumo-auto-detail-label">Prompt</span>
          <p>{view.prompt ?? UNREADABLE_PROMPT}</p>
        </div>
      ) : null}
    </li>
  );
}

function GroupHead(props: {
  readonly group: ScheduleGroup;
  readonly machine: string;
  readonly info: PresentMachine | undefined;
}): ReactNode {
  const { group, machine, info } = props;
  if (group.kind === 'pinned') {
    return (
      <div className="rumo-auto-group">
        {info?.online === false ? (
          <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
        ) : (
          <Desktop size={ICON} weight="bold" aria-hidden="true" />
        )}
        <strong>Pinned to {machine}</strong>
        {info?.online === false ? <span data-offline="">offline</span> : null}
      </div>
    );
  }
  return (
    <div className="rumo-auto-group">
      <Shuffle size={ICON} weight="bold" aria-hidden="true" />
      <strong>Any machine</strong>
      <span>{machine} may take these, or another machine</span>
    </div>
  );
}

export function SchedulesSection(props: {
  readonly data: SchedulesData | null;
  readonly groups: readonly ScheduleGroup[];
  readonly machine: string | null;
  readonly project: string | null;
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly machines: readonly PresentMachine[];
  readonly onlineWithinSeconds: number | null;
  readonly now: number;
}): ReactNode {
  const { data, groups, machine, project, projects, machines, now, onlineWithinSeconds } = props;
  const seen = machines.map((entry) => ({
    name: entry.machine.name,
    lastSeenAt: entry.lastSeenAt,
  }));
  const noteOf = (card: BoardCard): string | null =>
    taskNote(card, {
      now,
      offline: offlineMachine(card.task, seen, onlineWithinSeconds, now),
      usageHoldUntil: null,
    });
  const [editing, setEditing] = useState<ScheduleView | null>(null);
  const [deleting, setDeleting] = useState<ScheduleView | null>(null);
  const { failure: pauseFailure, report, clear } = useFailure<string>();
  const [removed, setRemoved] = useState<{ id: string; next: string | undefined } | null>(null);
  const section = useRef<HTMLElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (removed === null || deleting !== null) return;
    if (data?.schedules?.some((view) => view.wire.id === removed.id) === true) return;
    const next = section.current?.querySelector<HTMLElement>(`[data-delete="${removed.next}"]`);
    (next ?? newButton.current)?.focus();
    setRemoved(null);
  });
  const remove = async (view: ScheduleView): Promise<void> => {
    const order = groups.flatMap((group) => group.schedules);
    const at = order.findIndex((listed) => listed.wire.id === view.wire.id);
    const next = (order[at + 1] ?? order[at - 1])?.wire.id;
    await data?.remove(view.wire.id);
    setRemoved({ id: view.wire.id, next });
  };
  const { enabled, open } = useNewTask();
  const places = useRunsOnData('');
  const { tasks } = useTaskList();
  const tasksBySchedule = useMemo(() => {
    const grouped = new Map<string, BoardCard[]>();
    for (const card of tasks.data ?? []) {
      const id = card.task.scheduleId;
      if (id === null) continue;
      const listed = grouped.get(id);
      if (listed === undefined) grouped.set(id, [card]);
      else listed.push(card);
    }
    return grouped;
  }, [tasks.data]);
  const pause = (view: ScheduleView): void => {
    clear();
    void data
      ?.setPaused(view.wire.id, !view.wire.paused)
      .catch((error: unknown) =>
        report(
          failureSentence(
            view.wire.paused
              ? 'The schedule could not be resumed.'
              : 'The schedule could not be paused.',
            error,
          ),
          view.wire.id,
        ),
      );
  };
  const shown = groups.reduce((sum, group) => sum + group.schedules.length, 0);
  const loading = data !== null && data.offered && !data.failed && data.schedules === undefined;
  const infoOf = (name: string | null): PresentMachine | undefined =>
    machines.find((candidate) => candidate.machine.name === name);

  return (
    <section
      ref={section}
      className="rumo-auto-section"
      aria-labelledby="rumo-auto-schedules"
      aria-busy={loading ? 'true' : undefined}
    >
      <div className="rumo-auto-head">
        <CalendarDots size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-auto-schedules">Schedules</h2>
        {data?.schedules === undefined || shown === 0 ? null : (
          <span className="rumo-auto-count">{scheduleCount(shown, project, machine)}</span>
        )}
        <Button
          ref={newButton}
          className="rumo-auto-head-end"
          variant="default"
          disabled={!enabled}
          leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
          onClick={() => open({ when: 'repeating' })}
        >
          New schedule
        </Button>
      </div>
      {data !== null && !data.offered ? (
        <p className="rumo-auto-note">{SCHEDULES_UNAVAILABLE}</p>
      ) : null}
      {data?.failed === true ? (
        <LoadFailed onRetry={data.retry}>The schedules could not be loaded.</LoadFailed>
      ) : null}
      {data?.schedules !== undefined && shown === 0 && machine === null ? (
        <p className="rumo-auto-note">{project === null ? NO_SCHEDULES : noSchedulesIn(project)}</p>
      ) : null}
      {loading ? <LoadingShape shape="rows" /> : null}
      {shown === 0 ? null : (
        <div className="rumo-auto-list rumo-auto-table">
          <div className="rumo-auto-columns" aria-hidden="true">
            <span>Schedule</span>
            <span>Rule</span>
            <span>Runs on</span>
            <span>Next run</span>
          </div>
          {groups.map((group) => (
            <div key={group.kind}>
              {machine === null ? null : (
                <GroupHead group={group} machine={machine} info={infoOf(machine)} />
              )}
              <ul
                aria-label={
                  group.kind === 'pinned'
                    ? `Pinned to ${machine}`
                    : group.kind === 'any'
                      ? 'Any machine'
                      : 'Schedules'
                }
              >
                {group.schedules.map((view) => (
                  <ScheduleRow
                    key={view.wire.id}
                    view={view}
                    listed={data?.schedules ?? []}
                    project={
                      projects?.find((entry) => entry.id === view.wire.projectId)?.label ?? null
                    }
                    now={now}
                    showMachine={group.kind === 'all'}
                    info={infoOf(view.wire.machine)}
                    path={directoryOf(places.groups, placeOf(view.wire))?.directory.path ?? null}
                    noteOf={noteOf}
                    tasks={tasksBySchedule.get(view.wire.id) ?? []}
                    tasksFailed={loadFailed(tasks)}
                    onRetryTasks={() => void tasks.refetch()}
                    failure={pauseFailure?.key === view.wire.id ? pauseFailure.sentence : null}
                    onPause={() => pause(view)}
                    onEdit={() => setEditing(view)}
                    onDelete={() => setDeleting(view)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {data === null ? null : (
        <>
          <ScheduleEditDialog
            view={editing}
            onClose={() => setEditing(null)}
            onSave={(view, edit) => data.update(view, edit)}
          />
          <DeleteScheduleDialog
            view={deleting}
            followed={
              deleting !== null &&
              data.schedules?.some(
                (listed) => listed.wire.after?.scheduleId === deleting.wire.id,
              ) === true
            }
            onClose={() => setDeleting(null)}
            onDelete={remove}
          />
        </>
      )}
    </section>
  );
}
