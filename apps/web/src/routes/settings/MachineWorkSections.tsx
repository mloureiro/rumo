import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { useCompactShell } from '../../components/index.js';
import {
  ArrowRight,
  CalendarDots,
  CaretRight,
  Clock,
  FolderOpen,
  Repeat,
  Rss,
} from '../../components/icons.js';
import type { ProjectEntry } from '../../projects/index.js';
import {
  FeedList,
  MACHINE_PARAM,
  ScheduleEditDialog,
  repeatText,
  useFeeds,
  type ScheduleView,
} from '../automation/index.js';
import { inText, parseTime } from '../board/format.js';
import type { MachineDirectory } from './machine-detail-data.js';
import { usePinnedSchedules } from './machine-detail-data.js';

export const NO_PINNED =
  'No schedule is pinned to this machine. Unpinned schedules run on any machine.';

const ICON = 'var(--rumo-icon-md)';

export function MachineFeedsSection(props: {
  readonly machine: string;
  readonly now: number;
  readonly noDirectories: boolean;
}): ReactNode {
  const { machine, now, noDirectories } = props;
  const compact = useCompactShell();
  const data = useFeeds();
  const count = data?.machines?.find((group) => group.name === machine)?.feeds.length;
  return (
    <section className="rumo-settings-section" aria-labelledby="rumo-machine-feeds">
      <div className="rumo-settings-section-head">
        <Rss size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-machine-feeds">Feeds on this machine</h2>
        {count === undefined || count === 0 ? null : (
          <span className="rumo-settings-count-text">{count}</span>
        )}
        <Link className="rumo-settings-link-end" to="/automation">
          All feeds on Automation
          <ArrowRight size={ICON} weight="bold" aria-hidden="true" />
        </Link>
      </div>
      <p className="rumo-settings-note">
        {compact ? (
          <>
            Read-only here: defined in the machine’s <code>config.yaml</code>.
          </>
        ) : (
          <>
            Defined in this machine’s <code>config.yaml</code>, so read-only here. Pause and Run now
            reach the machine on its next check. Feeds are not filtered by the project in the
            header.
          </>
        )}
      </p>
      <FeedList
        data={data}
        machine={machine}
        now={now}
        machineHead={false}
        actionsMenu={compact}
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
    </section>
  );
}

function PinnedRow(props: {
  readonly view: ScheduleView;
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
          <span className="rumo-pinned-title">{view.title}</span>
          <span className="rumo-pinned-meta">
            <span>
              <Repeat size={ICON} weight="bold" aria-hidden="true" />
              {repeatText(wire)}
            </span>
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
    <section className="rumo-settings-section" aria-labelledby="rumo-machine-schedules">
      <div className="rumo-settings-section-head">
        <CalendarDots size={ICON} weight="bold" aria-hidden="true" />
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
      {data !== null && data.offered && pinned?.length === 0 ? (
        <p className="rumo-settings-note">{NO_PINNED}</p>
      ) : null}
      {data?.failed === true ? (
        <p className="rumo-settings-error" role="alert">
          The schedules could not be loaded.
        </p>
      ) : null}
      {pinned === undefined || pinned.length === 0 ? null : (
        <ul className="rumo-pinned-list" aria-label="Schedules pinned here">
          {pinned.map((view) => (
            <PinnedRow
              key={view.wire.id}
              view={view}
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
