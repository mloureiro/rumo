import { Anchor } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { agoText, parseTime } from '../../../time/format.js';
import { useSchedules } from '../../automation/schedule-data.js';
import type { TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';

const CREATOR_LABELS = { user: 'you', agent: 'an agent', intake: 'intake' } as const;

function ScheduleLine(props: { readonly scheduleId: string }): ReactNode {
  const schedule = useSchedules(null)?.schedules?.find(
    (candidate) => candidate.wire.id === props.scheduleId,
  );
  if (schedule === undefined) return null;
  return (
    <span className="rumo-task-byline">
      From the schedule{' '}
      <Anchor inherit component={Link} to="/automation">
        {schedule.title}
      </Anchor>
    </span>
  );
}

export function OriginGroup(props: { readonly view: TaskView; readonly now: number }): ReactNode {
  const { task } = props.view;
  const created = parseTime(task.createdAt);
  return (
    <DetailsGroup name="Origin">
      <span className="rumo-task-byline">
        Created by {CREATOR_LABELS[task.createdBy]}
        {created === null ? null : `, ${agoText(created, props.now)}`}
      </span>
      {task.scheduleId === null ? null : <ScheduleLine scheduleId={task.scheduleId} />}
    </DetailsGroup>
  );
}
