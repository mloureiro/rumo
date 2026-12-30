import type { ReactNode } from 'react';

import { Robot } from '../../components/icons.js';
import { agoText, fullDateText, parseTime } from '../../time/format.js';

export function WhoLine(props: {
  readonly author: string;
  readonly by?: string | undefined;
  readonly robot: boolean;
  readonly kind?: string;
  readonly createdAt: string;
  readonly now: number;
  readonly before?: ReactNode;
  readonly after?: ReactNode;
}): ReactNode {
  const { author, by, robot, kind, createdAt, now, before = null, after = null } = props;
  const created = parseTime(createdAt);
  return (
    <div className="rumo-task-who">
      {before}
      {robot ? <Robot size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" /> : null}
      <span>
        <strong title={by}>{author}</strong>
        {kind === undefined ? null : ` · ${kind}`}
        {created === null ? null : (
          <time dateTime={createdAt} title={fullDateText(created)}>
            {' '}
            · {agoText(created, now)}
          </time>
        )}
      </span>
      {after}
    </div>
  );
}
