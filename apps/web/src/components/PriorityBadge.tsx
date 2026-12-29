import type { Priority } from '@rumo/contract';
import type { ReactNode } from 'react';

import { PRIORITY_LOOKS } from './badge-maps.js';
import { LookBadge, type LookBadgeProps } from './LookBadge.js';

export type PriorityBadgeProps = Omit<LookBadgeProps, 'look' | 'label'> & {
  readonly priority: Priority;
};

export function PriorityBadge(props: PriorityBadgeProps): ReactNode {
  const { priority, ...rest } = props;
  const look = PRIORITY_LOOKS[priority];
  return look === undefined ? null : <LookBadge look={look} shape="tag" {...rest} />;
}
