import { Button } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import {
  CalendarBlank,
  Desktop,
  GitBranch,
  Repeat,
  Shuffle,
  WifiSlash,
} from '../../components/icons.js';
import {
  FormFailure,
  LoadFailed,
  LoadingShape,
  PriorityBadge,
  STATUS_LOOKS,
  StatusBadge,
  useNewTask,
} from '../../components/index.js';
import { awayWord, type PresentMachine } from '../../components/machines/index.js';
import { directoryOf, useRunsOnData } from '../../components/runs-on/index.js';
import { projectPageHref, type ProjectEntry } from '../../projects/index.js';
import { notOffered } from '../../servers/index.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { scheduleHref, type ScheduleGroup } from './automation-model.js';
import { useScheduleControls } from './schedule-controls.js';
import type { SchedulesData } from './schedule-data.js';
import {
  endTexts,
  followersOf,
  followsText,
  isUnreadable,
  nextRunText,
  placeOf,
  repeatText,
  type ScheduleView,
} from './schedule-model.js';
import { useScheduleTasks } from './schedule-tasks.js';
import { TASKS_FAILED } from './ScheduleDetail.js';
import { PlaceText, ProjectName, ScheduleActions, ScheduleName } from './ScheduleParts.js';

export const NO_SCHEDULES = 'There are no schedules.';
export const noSchedulesIn = (project: string): string => `No schedules in ${project}.`;
export const HOW_TO_REPEAT =
  'A schedule repeats a task you wrote. Create one with New task and Repeating.';
export const SCHEDULES_UNAVAILABLE = notOffered('schedules');

const ICON = 'var(--rumo-icon-sm)';
const ROW_TASKS = 3;

function Occurrence(props: { readonly card: BoardCard; readonly note: string | null }): ReactNode {
  const { card, note } = props;
  const look = STATUS_LOOKS[card.task.status];
  const Glyph = look.icon;
  const shown = card.task.status === 'done' && card.task.autoDone ? 'Auto-done' : note;
  return (
    <Link to={`/tasks/${card.task.id}`} className="rumo-auto-occurrence">
      <Glyph size={ICON} weight={look.weight} color={look.color} aria-hidden="true" />
      <span>
        <strong style={{ color: look.color }}>{look.label}</strong>
        {shown === null ? '' : ` · ${shown}`}
      </span>
    </Link>
  );
}

function ScheduleRow(props: {
  readonly view: ScheduleView;
  readonly listed: readonly ScheduleView[];
  readonly project: ProjectEntry | undefined;
  readonly inProject: boolean;
  readonly now: number;
  readonly search: string;
  readonly info: PresentMachine | undefined;
  readonly path: string | null;
  readonly tasks: readonly BoardCard[];
  readonly noteOf: (card: BoardCard) => string | null;
  readonly failure: string | null;
  readonly onPause: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}): ReactNode {
  const { view, listed, now, tasks, search } = props;
  const { wire } = view;
  const next = nextRunText(wire, listed, now);
  const rule = repeatText(wire, listed);
  const marked =
    wire.priority === 'urgent' || wire.priority === 'high' || wire.paused || wire.ended;
  const more = tasks.length - ROW_TASKS;
  return (
    <li className="rumo-auto-row" data-dim={wire.paused || wire.ended ? '' : undefined}>
      <div className="rumo-auto-title">
        <Link
          to={scheduleHref(wire.id, search)}
          className="rumo-auto-title-link"
          data-unreadable={isUnreadable(view) ? '' : undefined}
        >
          <ScheduleName view={view} />
        </Link>
        {props.project === undefined ? null : <ProjectName project={props.project} />}
        {marked ? (
          <span className="rumo-auto-marks">
            <PriorityBadge priority={wire.priority} />
            {wire.paused ? <StatusBadge status="paused" shape="tag" /> : null}
            {wire.ended ? <StatusBadge status="ended" shape="tag" /> : null}
          </span>
        ) : null}
      </div>
      <div className="rumo-auto-cell rumo-auto-rule">
        <span className="rumo-auto-cell-name">Rule</span>
        <div>
          {wire.cron !== null && rule.startsWith(wire.cron) ? (
            <span>
              <span className="rumo-auto-cron">{wire.cron}</span>
              {rule.slice(wire.cron.length)}
            </span>
          ) : (
            <span>{rule}</span>
          )}
          {endTexts(wire).map((end) => (
            <span key={end} className="rumo-auto-end">
              {end}
            </span>
          ))}
          {props.inProject
            ? followersOf(wire.id, listed).map((follower) => (
                <span key={follower.wire.id} className="rumo-auto-follower">
                  <GitBranch size={ICON} weight="bold" aria-hidden="true" />
                  <span>
                    {follower.title} runs{' '}
                    {followsText(follower.wire.after as NonNullable<typeof follower.wire.after>)}
                  </span>
                </span>
              ))
            : null}
        </div>
      </div>
      <div className="rumo-auto-cell rumo-auto-runs-on">
        <span className="rumo-auto-cell-name">Runs on</span>
        <PlaceText machine={wire.machine} info={props.info} path={props.path} />
      </div>
      {next === null ? null : (
        <div className="rumo-auto-cell rumo-auto-next">
          <span className="rumo-auto-cell-name">Next run</span>
          <span>{next}</span>
        </div>
      )}
      {tasks.length === 0 ? null : (
        <ul className="rumo-auto-occurrences" aria-label={`Tasks of ${view.title}`}>
          {tasks.slice(0, ROW_TASKS).map((card) => (
            <li key={card.task.id}>
              <Occurrence card={card} note={props.noteOf(card)} />
            </li>
          ))}
          {more > 0 ? (
            <li>
              <Link to={scheduleHref(wire.id, search)} className="rumo-auto-occurrence">
                {more} more
              </Link>
            </li>
          ) : null}
        </ul>
      )}
      <ScheduleActions
        view={view}
        onPause={props.onPause}
        onEdit={props.onEdit}
        onDelete={props.onDelete}
      />
      <FormFailure reason={props.failure} />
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
        {info?.online === false ? <span data-offline="">{awayWord(info.stopped)}</span> : null}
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

function NoSchedules(props: {
  readonly project: string | null;
  readonly projectId: string | null;
}): ReactNode {
  const { project, projectId } = props;
  const places = useRunsOnData(projectId ?? '');
  const lacksDirectory = places.state === 'ready' && places.loaded && !places.hasDirectory;
  return (
    <div className="rumo-auto-card rumo-auto-empty">
      <CalendarBlank size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
      <h3>{project === null ? NO_SCHEDULES : noSchedulesIn(project)}</h3>
      <p>{HOW_TO_REPEAT}</p>
      {project !== null && projectId !== null && lacksDirectory ? (
        <p>
          {project} has no directory yet, so its schedules cannot run.{' '}
          <Link to={projectPageHref(projectId)} className="rumo-auto-link">
            Add a directory
          </Link>
        </p>
      ) : null}
    </div>
  );
}

export function SchedulesSection(props: {
  readonly data: SchedulesData | null;
  readonly groups: readonly ScheduleGroup[];
  readonly machine: string | null;
  readonly project: string | null;
  readonly projectId: string | null;
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly machines: readonly PresentMachine[];
  readonly onlineWithinSeconds: number | null;
  readonly now: number;
  readonly search: string;
}): ReactNode {
  const { data, groups, machine, project, projectId, projects, machines, now, search } = props;
  const [removed, setRemoved] = useState<{ id: string; next: string | undefined } | null>(null);
  const section = useRef<HTMLElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const controls = useScheduleControls(data, (view) => {
    const order = groups.flatMap((group) => group.schedules);
    const at = order.findIndex((listed) => listed.wire.id === view.wire.id);
    setRemoved({ id: view.wire.id, next: (order[at + 1] ?? order[at - 1])?.wire.id });
  });
  useEffect(() => {
    if (removed === null || controls.deleting !== null) return;
    if (data?.schedules?.some((view) => view.wire.id === removed.id) === true) return;
    const next = section.current?.querySelector<HTMLElement>(`[data-delete="${removed.next}"]`);
    (next ?? newButton.current)?.focus();
    setRemoved(null);
  });
  const { enabled, open } = useNewTask();
  const places = useRunsOnData('');
  const tasks = useScheduleTasks(machines, props.onlineWithinSeconds, now);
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
        <h2 id="rumo-auto-schedules">Schedules</h2>
        {data?.schedules === undefined || shown === 0 ? null : (
          <span className="rumo-auto-count">
            {project === null ? shown : `${shown} in ${project}`}
          </span>
        )}
        <Button
          ref={newButton}
          className="rumo-auto-head-end rumo-auto-accent"
          variant="default"
          disabled={!enabled}
          leftSection={<Repeat size={ICON} weight="bold" aria-hidden="true" />}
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
        <NoSchedules project={project} projectId={projectId} />
      ) : null}
      {loading ? <LoadingShape shape="rows" /> : null}
      {shown > 0 && tasks.failed ? (
        <LoadFailed onRetry={tasks.retry}>{TASKS_FAILED}</LoadFailed>
      ) : null}
      {shown === 0 ? null : (
        <div className="rumo-auto-table">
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
                className="rumo-auto-rows"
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
                      projectId === null
                        ? projects?.find((entry) => entry.id === view.wire.projectId)
                        : undefined
                    }
                    inProject={projectId !== null}
                    now={now}
                    search={search}
                    info={infoOf(view.wire.machine)}
                    path={directoryOf(places.groups, placeOf(view.wire))?.directory.path ?? null}
                    noteOf={tasks.noteOf}
                    tasks={tasks.of(view.wire.id)}
                    failure={controls.failureOf(view)}
                    onPause={() => controls.pause(view)}
                    onEdit={() => controls.edit(view)}
                    onDelete={() => controls.remove(view)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {controls.dialogs}
    </section>
  );
}
