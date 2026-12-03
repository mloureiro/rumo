import type { TaskStatus } from '@rumo/contract';
import type { ReactNode } from 'react';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { Clock } from '../../components/icons.js';
import './board.css';
import { COLUMN_LABELS, canDropOn } from './columns.js';
import { useColumnDrop } from './drag.js';

const tasks = (count: number): string => (count === 1 ? '1 task' : `${count} tasks`);

export function railName(status: TaskStatus, count: number, waiting: number): string {
  if (status === 'running' && waiting > 0) {
    return `Show Running (${count}) and Waiting (${waiting})`;
  }
  if (status === 'needs-me') {
    return `Show the Needs me column, ${count === 1 ? '1 task needs' : `${count} tasks need`} you`;
  }
  return `Show the ${COLUMN_LABELS[status]} column, ${tasks(count)}`;
}

export function ColumnRail(props: {
  readonly status: TaskStatus;
  readonly count: number;
  readonly waiting: number;
  readonly onRestore: () => void;
}): ReactNode {
  const { status, count, waiting } = props;
  const drop = useColumnDrop(status, canDropOn(status));
  const look = STATUS_LOOKS[status];
  const Glyph = look.icon;
  const tinted = status === 'needs-me' && count > 0;
  const pairWaiting = status === 'running' && waiting > 0;
  return (
    <button
      type="button"
      ref={drop.setNodeRef}
      className="rumo-rail"
      aria-label={railName(status, count, waiting)}
      data-column={status}
      data-width="rail"
      data-tinted={tinted ? 'true' : undefined}
      data-over={drop.isOver ? 'true' : undefined}
      onClick={props.onRestore}
    >
      <Glyph
        className="rumo-col-icon"
        size="var(--rumo-icon-md)"
        weight={look.weight}
        aria-hidden="true"
      />
      <span className="rumo-rail-label" aria-hidden="true">
        {COLUMN_LABELS[status]}
      </span>
      <span className="rumo-rail-count" aria-hidden="true">
        {count}
      </span>
      {pairWaiting ? (
        <>
          <span className="rumo-rail-rule" aria-hidden="true" />
          <span className="rumo-rail-waiting" aria-hidden="true">
            <Clock size="var(--rumo-icon-md)" weight="bold" />
            {waiting}
          </span>
        </>
      ) : null}
    </button>
  );
}
