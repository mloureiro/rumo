import { Anchor } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { ArrowsClockwise } from '../../components/icons.js';
import { useSchedules } from '../automation/schedule-data.js';
import { repeatText } from '../automation/schedule-model.js';
import type { TaskView } from './task-model.js';
import { WaitsLine } from './WaitsLine.js';

function Occurrence(props: { readonly scheduleId: string }): ReactNode {
  const schedule = useSchedules(null)?.schedules?.find(
    (candidate) => candidate.wire.id === props.scheduleId,
  );
  return (
    <div className="rumo-task-notice" role="note">
      <p>
        <ArrowsClockwise size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" /> Occurrence
        of{' '}
        {schedule === undefined ? (
          'a repeating task'
        ) : (
          <Anchor inherit component={Link} to="/automation">
            {schedule.title}
          </Anchor>
        )}
      </p>
      {schedule === undefined ? null : <p>{repeatText(schedule.wire)}</p>}
    </div>
  );
}

export function TaskNotices(props: {
  readonly view: TaskView;
  readonly resumes: string | null;
  readonly onStartAnyway: () => Promise<void>;
}): ReactNode {
  const { view, resumes } = props;
  const { task } = view;
  return (
    <>
      {task.closed ? (
        <p className="rumo-task-notice" role="note">
          This task is closed. Workers ignore it.
        </p>
      ) : null}
      {view.dependencies.length === 0 ? null : (
        <div className="rumo-task-notice">
          <WaitsLine
            dependencies={view.dependencies}
            status={task.status}
            onStartAnyway={props.onStartAnyway}
          />
        </div>
      )}
      {task.scheduleId === null ? null : <Occurrence scheduleId={task.scheduleId} />}
      {resumes === null ? null : (
        <p className="rumo-task-notice" role="note">
          {resumes}
        </p>
      )}
      {task.status === 'running' && task.borrowed ? (
        <p className="rumo-task-notice" role="note">
          Running in another lane&apos;s slot.
        </p>
      ) : null}
      {view.alerts.length === 0 ? null : (
        <div className="rumo-task-notice" role="note">
          <p>
            <strong>Parts of this task cannot be read here</strong>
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
