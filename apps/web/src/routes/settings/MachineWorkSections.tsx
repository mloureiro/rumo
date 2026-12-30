import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import {
  LoadFailed,
  LoadingShape,
  PriorityBadge,
  STATUS_LOOKS,
  StatusBadge,
  loadFailed,
  useCompactShell,
} from '../../components/index.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import { ArrowRight, CaretRight, Clock, FolderOpen, Repeat } from '../../components/icons.js';
import {
  offlineMachine,
  usageHoldUntil,
  type PresentMachine,
} from '../../components/machines/index.js';
import { isPinned } from '../../components/machines/pinned-offline.js';
import type { BoardCard } from '../../tasks/card-model.js';
import type { ProjectEntry } from '../../projects/index.js';
import { useNow } from '../../time/clock.js';
import { taskNote } from '../task-note.js';
import {
  FEEDS_HREF,
  FeedList,
  UnreadableFeeds,
  MACHINE_PARAM,
  ScheduleEditDialog,
  repeatText,
  useFeeds,
  type ScheduleView,
} from '../automation/index.js';
import { useTaskList } from '../../tasks/task-list.js';
import { inText, parseTime } from '../../time/format.js';
import type { MachineDirectory } from './machine-detail-data.js';
import { useMachineUsages, usePinnedSchedules } from './machine-detail-data.js';
import { SettingsSection } from './settings-parts.js';

export const NO_PINNED =
  'No schedule is pinned to this machine. Unpinned schedules run on any machine.';

const HOLD = 'Usage hold';
const ICON = 'var(--rumo-icon-md)';

const TASK_ORDER = ['running', 'todo', 'waiting'] as const;

export function MachineTasksSection(props: {
  readonly present: PresentMachine;
  readonly onlineWithinSeconds: number | null;
  readonly projects: readonly ProjectEntry[] | undefined;
}): ReactNode {
  const { present, onlineWithinSeconds } = props;
  const machine = present.machine.name;
  const now = useNow();
  const seen = [{ name: machine, lastSeenAt: present.lastSeenAt, stopped: present.stopped }];
  const { tasks } = useTaskList();
  const usage = useMachineUsages([present.machine]).get(machine);
  const holding =
    usage === undefined
      ? null
      : {
          name: machine,
          heldUntil: usage.heldUntil,
          openTasks: usage.openTasks,
          incompatible: present.machine.clientStatus === 'incompatible',
          lastSeenAt: present.lastSeenAt,
          stopped: present.stopped,
        };
  const noteOf = (card: BoardCard): string | null =>
    taskNote(card, {
      now,
      offline: offlineMachine(card.task, seen, onlineWithinSeconds, now),
      usageHoldUntil:
        holding !== null && isPinned(card.task)
          ? usageHoldUntil(card.task, [holding], onlineWithinSeconds, now)
          : null,
    });
  const failed = loadFailed(tasks);
  const here = TASK_ORDER.flatMap((status) =>
    (tasks.data ?? []).filter(
      (card) => card.task.machine === machine && card.task.status === status,
    ),
  );
  if (here.length === 0 && !failed) return null;
  return (
    <SettingsSection id="rumo-machine-tasks" title="Tasks here">
      {failed ? (
        <LoadFailed onRetry={() => void tasks.refetch()}>The tasks could not be loaded.</LoadFailed>
      ) : null}
      {here.length === 0 ? null : (
        <ul className="rumo-settings-rows" aria-label="Tasks here">
          {here.map((card) => {
            const look = STATUS_LOOKS[card.task.status];
            const note = noteOf(card);
            const project = props.projects?.find((entry) => entry.id === card.task.projectId);
            return (
              <li key={card.task.id} className="rumo-settings-row-item">
                <look.icon
                  size={ICON}
                  weight={look.weight}
                  style={{ color: look.color }}
                  aria-hidden="true"
                />
                <div className="rumo-settings-row-body">
                  <Link className="rumo-machine-task" to={`/tasks/${card.task.id}`}>
                    <EntityGlyph value={card.icon} />
                    <span>{card.title}</span>
                  </Link>
                  <span className="rumo-settings-row-meta">
                    <StatusBadge status={card.task.status} shape="tag" />
                    {project === undefined ? null : <span>{project.label}</span>}
                    {note === null ? null : note.startsWith(HOLD) ? (
                      <span className="rumo-settings-tag" data-tone="warning">
                        {note}
                      </span>
                    ) : (
                      <span>{note}</span>
                    )}
                    <PriorityBadge priority={card.task.priority} shape="tag" />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsSection>
  );
}

export function MachineFeedsSection(props: {
  readonly machine: string;
  readonly now: number;
  readonly noDirectories: boolean;
  readonly revoked: boolean;
}): ReactNode {
  const { machine, now, noDirectories, revoked } = props;
  const compact = useCompactShell();
  const data = useFeeds();
  const count = data?.machines?.find((group) => group.name === machine)?.feeds.length;
  return (
    <section
      className="rumo-settings-section rumo-settings-card"
      aria-labelledby="rumo-machine-feeds"
    >
      <div className="rumo-settings-section-head">
        <h2 id="rumo-machine-feeds">Feeds on this machine</h2>
        {count === undefined || count === 0 ? null : (
          <span className="rumo-settings-count-text">{count}</span>
        )}
        <Link className="rumo-settings-link-end" to={FEEDS_HREF}>
          All feeds on Automation
          <ArrowRight size={ICON} weight="bold" aria-hidden="true" />
        </Link>
      </div>
      {revoked ? (
        <UnreadableFeeds>{`The feeds of ${machine} cannot be read here.`}</UnreadableFeeds>
      ) : null}
      {revoked ? null : (
        <>
          <p className="rumo-settings-note">
            {compact ? (
              <>
                Read-only here: defined in the machine’s <code>config.yaml</code>.
              </>
            ) : (
              <>
                Defined in this machine’s <code>config.yaml</code>, so read-only here. Pause and Run
                now reach the machine on its next check. Feeds are not filtered by the project in
                the header.
              </>
            )}
          </p>
          <FeedList
            data={data}
            machine={machine}
            now={now}
            machineHead={false}
            empty={
              noDirectories ? (
                <p className="rumo-settings-note">
                  No feeds. A feed runs in one of the machine’s directories, so it needs one first.
                </p>
              ) : (
                <div className="rumo-settings-empty">
                  <p>No feeds on this machine.</p>
                  <p className="rumo-settings-note">
                    Add one on the machine: <code>rumo feeds add {machine} &lt;file&gt;</code>
                  </p>
                </div>
              )
            }
          />
        </>
      )}
    </section>
  );
}

function PinnedRow(props: {
  readonly view: ScheduleView;
  readonly listed: readonly ScheduleView[];
  readonly now: number;
  readonly place: string | null;
  readonly onOpen: () => void;
}): ReactNode {
  const { view, now, place } = props;
  const { wire } = view;
  const next = wire.paused || wire.ended ? null : inText(parseTime(wire.nextRunAt) ?? 0, now);
  return (
    <li>
      <button type="button" className="rumo-pinned-row" onClick={props.onOpen}>
        <span className="rumo-pinned-text">
          <span className="rumo-pinned-title">
            <EntityGlyph value={view.icon} />
            <span>{view.title}</span>
          </span>
          <span className="rumo-pinned-meta">
            <span>
              <Repeat size={ICON} weight="bold" aria-hidden="true" />
              {repeatText(wire, props.listed)}
            </span>
            {wire.paused ? <StatusBadge status="paused" /> : null}
            {wire.ended ? <StatusBadge status="ended" /> : null}
            {next === null ? null : (
              <span>
                <Clock size={ICON} weight="bold" aria-hidden="true" />
                Next run {next}
              </span>
            )}
            {place === null ? null : (
              <span>
                <FolderOpen size={ICON} weight="bold" aria-hidden="true" />
                {place}
              </span>
            )}
          </span>
        </span>
        <CaretRight size={ICON} weight="bold" aria-hidden="true" />
      </button>
    </li>
  );
}

export function MachineSchedulesSection(props: {
  readonly machine: string;
  readonly now: number;
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly directories: readonly MachineDirectory[] | undefined;
}): ReactNode {
  const { machine, now, projects, directories } = props;
  const { data, pinned } = usePinnedSchedules(machine);
  const [editing, setEditing] = useState<ScheduleView | null>(null);
  const placeOf = (view: ScheduleView): string | null => {
    const project = projects?.find((entry) => entry.id === view.wire.projectId)?.label;
    const path = directories?.find((entry) => entry.id === view.wire.directoryId)?.path;
    return [project, path].filter((part) => part !== undefined).join(' › ') || null;
  };
  return (
    <section
      className="rumo-settings-section rumo-settings-card"
      aria-labelledby="rumo-machine-schedules"
    >
      <div className="rumo-settings-section-head">
        <h2 id="rumo-machine-schedules">Schedules pinned here</h2>
        {pinned === undefined || pinned.length === 0 ? null : (
          <span className="rumo-settings-count-text">{pinned.length}</span>
        )}
        {pinned === undefined || pinned.length === 0 ? null : (
          <Link
            className="rumo-settings-link-end"
            to={`/automation?${MACHINE_PARAM}=${encodeURIComponent(machine)}`}
          >
            Open in Automation, filtered by this machine
            <ArrowRight size={ICON} weight="bold" aria-hidden="true" />
          </Link>
        )}
      </div>
      {data !== null && data.offered && !data.failed && data.schedules === undefined ? (
        <LoadingShape shape="card" />
      ) : null}
      {data !== null && data.offered && pinned?.length === 0 ? (
        <p className="rumo-settings-note">{NO_PINNED}</p>
      ) : null}
      {data?.failed === true ? (
        <LoadFailed onRetry={data.retry}>The schedules could not be loaded.</LoadFailed>
      ) : null}
      {pinned === undefined || pinned.length === 0 ? null : (
        <ul className="rumo-pinned-list" aria-label="Schedules pinned here">
          {pinned.map((view) => (
            <PinnedRow
              key={view.wire.id}
              view={view}
              listed={data?.schedules ?? []}
              now={now}
              place={placeOf(view)}
              onOpen={() => setEditing(view)}
            />
          ))}
        </ul>
      )}
      {data === null ? null : (
        <ScheduleEditDialog
          view={editing}
          onClose={() => setEditing(null)}
          onSave={(view, edit) => data.update(view, edit)}
        />
      )}
    </section>
  );
}
