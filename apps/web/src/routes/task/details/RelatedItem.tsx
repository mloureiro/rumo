import type { ReactNode } from 'react';
import { Link } from 'react-router';

import type { BadgeStatus } from '../../../components/badge-maps.js';
import { StatusBadge } from '../../../components/index.js';
import { EntityGlyph } from '../../../components/IconGlyph.js';

export function RelatedItem(props: {
  readonly id: string;
  readonly title: string;
  readonly icon: string | null;
  readonly status: BadgeStatus | null;
  readonly state?: string | null;
  readonly mark?: string | null;
  readonly children?: ReactNode;
}): ReactNode {
  const { id, title, icon, status, state = null, mark = null, children } = props;
  return (
    <div className="rumo-details-item">
      <span className="rumo-details-item-main">
        <Link className="rumo-task-plain-link" to={`/tasks/${id}`}>
          <EntityGlyph value={icon} />
          {title}
        </Link>
        {status === null ? null : <StatusBadge status={status} />}
        {state === null ? null : <span className="rumo-task-waits-state">{state}</span>}
        {mark === null ? null : <span className="rumo-task-waits-state">{mark}</span>}
      </span>
      {children}
    </div>
  );
}
