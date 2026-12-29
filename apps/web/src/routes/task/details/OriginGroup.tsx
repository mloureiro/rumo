import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { EntityGlyph } from '../../../components/IconGlyph.js';
import { agoText, parseTime } from '../../../time/format.js';
import { useSchedules } from '../../automation/schedule-data.js';
import type { TaskView } from '../task-model.js';
import { DetailsGroup } from './DetailsGroup.js';

const CREATOR_LABELS = { user: 'you', agent: 'an agent', intake: 'intake' } as const;

export function OriginGroup(props: { readonly view: TaskView; readonly now: number }): ReactNode {
  const { task } = props.view;
  const schedules = useSchedules(null)?.schedules;
  const schedule =
    task.scheduleId === null
      ? undefined
      : schedules?.find((candidate) => candidate.wire.id === task.scheduleId);
  const created = parseTime(task.createdAt);
  return (
    <DetailsGroup name="Origin">
      <p className="rumo-details-text">
        {schedule === undefined ? (
          <>
            Created by {CREATOR_LABELS[task.createdBy]}
            {created === null ? null : ` · ${agoText(created, props.now)}`}
          </>
        ) : (
          <>
            Occurrence of{' '}
            <Link className="rumo-details-link" to="/automation">
              <EntityGlyph value={schedule.icon} /> {schedule.title}
            </Link>
          </>
        )}
      </p>
    </DetailsGroup>
  );
}
