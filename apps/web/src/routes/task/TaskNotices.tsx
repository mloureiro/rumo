import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { EntityGlyph } from '../../components/IconGlyph.js';
import { LockSimple, Repeat } from '../../components/icons.js';
import { useSchedules } from '../automation/schedule-data.js';
import { repeatText } from '../automation/schedule-model.js';
import type { TaskView } from './task-model.js';
import { closedNote } from './task-top-model.js';
import { WaitsLine } from './WaitsLine.js';

const ICON = 'var(--rumo-icon-md)';

function Occurrence(props: { readonly scheduleId: string }): ReactNode {
  const schedule = useSchedules(null)?.schedules?.find(
    (candidate) => candidate.wire.id === props.scheduleId,
  );
  return (
    <div className="rumo-task-notice" role="note">
      <p className="rumo-task-notice-line">
        <Repeat size={ICON} weight="bold" aria-hidden="true" />
        <span>
          Occurrence of{' '}
          {schedule === undefined ? (
            'a repeating task'
          ) : (
            <Link className="rumo-task-notice-link" to="/automation">
              <EntityGlyph value={schedule.icon} />
              {schedule.title}
            </Link>
          )}
        </span>
      </p>
      {schedule === undefined ? null : (
        <p className="rumo-task-notice-note">{repeatText(schedule.wire)}</p>
      )}
    </div>
  );
}

export function TaskNotices(props: {
  readonly view: TaskView;
  readonly starts: string | null;
  readonly runs: number | null;
  readonly now: number;
  readonly onStartAnyway: () => Promise<void>;
}): ReactNode {
  const { view, starts, runs, now } = props;
  const { task } = view;
  const kept = closedNote(view, runs, now);
  return (
    <>
      {task.closed ? (
        <div className="rumo-task-notice" role="note">
          <p className="rumo-task-notice-title">This task is closed. Workers ignore it.</p>
          {kept === null ? null : <p className="rumo-task-notice-note">{kept}</p>}
        </div>
      ) : null}
      {view.dependencies.length === 0 ? null : (
        <WaitsLine
          dependencies={view.dependencies}
          status={task.status}
          onStartAnyway={props.onStartAnyway}
        />
      )}
      {task.scheduleId === null ? null : <Occurrence scheduleId={task.scheduleId} />}
      {starts === null ? null : (
        <p className="rumo-task-hint" role="note">
          <Repeat size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          {starts}
        </p>
      )}
      {task.status === 'running' && task.borrowed ? (
        <p className="rumo-task-hint" role="note">
          Borrowed: Running in another lane&apos;s slot.
        </p>
      ) : null}
      {view.alerts.length === 0 ? null : (
        <div className="rumo-task-notice" role="note">
          <p className="rumo-task-notice-title">
            <LockSimple size={ICON} weight="bold" aria-hidden="true" />
            Parts of this task cannot be read here
          </p>
          <ul>
            {view.alerts.map((alert) => (
              <li key={alert}>{alert}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
