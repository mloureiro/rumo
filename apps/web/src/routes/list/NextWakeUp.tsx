import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Clock } from '../../components/icons.js';
import { useProjectFilter } from '../../projects/project-filter.js';
import { inText, parseTime } from '../../time/format.js';
import { useSchedules } from '../automation/schedule-data.js';
import './list.css';
import { SmallIcon } from './SmallIcon.js';

export function NextWakeUp(props: { readonly now: number }): ReactNode {
  const { projectId } = useProjectFilter();
  const schedules = useSchedules(projectId)?.schedules ?? [];
  const [next] = schedules
    .flatMap((view) => {
      const at = parseTime(view.wire.nextRunAt);
      return at === null || view.wire.paused || view.wire.ended ? [] : [{ view, at }];
    })
    .sort((left, right) => left.at - right.at);
  const due = next === undefined ? null : inText(next.at, props.now);
  if (next === undefined || due === null) return null;
  return (
    <ul className="rumo-list-signals" aria-label="Next wake-up">
      <li className="rumo-list-signal">
        <Clock size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        <span>Next wake-up:</span>
        <Link to="/automation">
          <SmallIcon icon={next.view.icon} />
          {next.view.title}
        </Link>
        <span>{due}</span>
      </li>
    </ul>
  );
}
